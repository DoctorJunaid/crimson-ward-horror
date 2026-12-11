"""
Headless Blender Python script to combine the 4 Mixamo infected skins with all
Mixamo horror animation clips from `raw_assets/Scary Zombie Pack.zip` and the
standalone `raw_assets/Zombie *.fbx` files, strip root XZ translation on
locomotion clips (`walk`, `run`, `crawl`, `running_crawl`), and export
compressed GLB files (< 3 MB each) into `public/assets/characters/`.

Usage:
  blender --background --python scripts/pack-mixamo-zombies.py
"""

import os
import shutil
import subprocess
import tempfile
import zipfile
import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW_DIR = os.path.join(ROOT, "raw_assets")
OUT_DIR = os.path.join(ROOT, "public", "assets", "characters")
ZIP_PATH = os.path.join(RAW_DIR, "Scary Zombie Pack.zip")

SKINS = [
    ("copzombie_l_actisdato.fbx", "copzombie.glb"),
    ("Zombiegirl W Kurniawan.fbx", "zombiegirl.glb"),
    ("Parasite L Starkie.fbx", "parasite.glb"),
    ("Pumpkinhulk L Shaw.fbx", "pumpkinhulk.glb"),
]

# Clip definitions: (canonical_name, candidate_filenames, strip_root_xz)
CLIPS = [
    ("idle", ["zombie idle.fbx"], False),
    ("walk", ["zombie walk.fbx"], True),
    ("run", ["zombie run.fbx"], True),
    ("crawl", ["Zombie Crawl.fbx", "zombie crawl.fbx"], True),
    ("running_crawl", ["running crawl.fbx"], True),
    ("attack", ["Zombie Attack.fbx", "zombie attack.fbx"], False),
    ("neck_bite", ["Zombie Neck Bite.fbx", "zombie neck bite.fbx"], False),
    ("biting", ["zombie biting.fbx"], False),
    ("reaction_hit", ["Zombie Reaction Hit.fbx"], False),
    ("scream", ["Zombie Scream.fbx", "zombie scream.fbx"], False),
    ("agonizing", ["Zombie Agonizing.fbx"], False),
    ("dying", ["Zombie Dying.fbx", "zombie dying.fbx"], False),
    ("death", ["zombie death.fbx"], False),
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def find_armature(objs):
    for obj in objs:
        if obj.type == "ARMATURE":
            return obj
    return None


def strip_hips_root_xz(action):
    """Zero XZ translation drift on Hips while preserving vertical Y bob."""
    for fcurve in action.fcurves:
        dp = fcurve.data_path.lower()
        if "hips" in dp and dp.endswith("location") and fcurve.array_index in (0, 2):
            if not fcurve.keyframe_points:
                continue
            base_val = fcurve.keyframe_points[0].co[1]
            for kp in fcurve.keyframe_points:
                kp.co[1] = base_val
                kp.handle_left[1] = base_val
                kp.handle_right[1] = base_val
            fcurve.update()


def remap_action_bones(action, target_armature):
    """Align Mixamo bone names (`mixamorig:Hips` vs `mixamorigHips`) to target rig."""
    target_map = {}
    for bone in target_armature.pose.bones:
        norm = bone.name.lower().replace("mixamorig:", "").replace("mixamorig", "").split("_")[0]
        target_map[norm] = bone.name

    for fcurve in action.fcurves:
        dp = fcurve.data_path
        if not dp.startswith('pose.bones["'):
            continue
        end = dp.find('"]', 12)
        if end < 0:
            continue
        src_bone = dp[12:end]
        norm = src_bone.lower().replace("mixamorig:", "").replace("mixamorig", "").split("_")[0]
        mapped = target_map.get(norm)
        if mapped and mapped != src_bone:
            fcurve.data_path = f'pose.bones["{mapped}"]{dp[end + 2:]}'


def resolve_clip_path(candidates, extracted_dir):
    for name in candidates:
        p1 = os.path.join(RAW_DIR, name)
        if os.path.isfile(p1):
            return p1
        p2 = os.path.join(extracted_dir, name)
        if os.path.isfile(p2):
            return p2
    return None


def pack_skin(skin_fbx, out_glb, extracted_dir):
    clear_scene()
    bpy.ops.import_scene.fbx(filepath=skin_fbx, automatic_bone_orientation=False)
    base_armature = find_armature(bpy.context.scene.objects)
    if base_armature is None:
        raise RuntimeError(f"No armature found in {skin_fbx}")

    if base_armature.animation_data is None:
        base_armature.animation_data_create()
    base_armature.animation_data.action = None
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    # Import each Mixamo animation clip and push it onto an NLA track
    for clip_name, candidates, strip_xz in CLIPS:
        clip_path = resolve_clip_path(candidates, extracted_dir)
        if not clip_path:
            print(f"  [warn] missing clip {clip_name}")
            continue

        before_objs = set(bpy.data.objects)
        before_acts = set(bpy.data.actions)
        bpy.ops.import_scene.fbx(filepath=clip_path, automatic_bone_orientation=False)
        new_objs = set(bpy.data.objects) - before_objs
        new_acts = [a for a in (set(bpy.data.actions) - before_acts) if a.fcurves]

        if new_acts:
            act = new_acts[0]
            act.name = clip_name
            remap_action_bones(act, base_armature)
            if strip_xz:
                strip_hips_root_xz(act)
            track = base_armature.animation_data.nla_tracks.new()
            track.name = clip_name
            start_frame = int(act.frame_range[0])
            strip = track.strips.new(clip_name, start_frame, act)
            strip.name = clip_name

        # Remove imported temporary rig/meshes
        for obj in new_objs:
            bpy.data.objects.remove(obj, do_unlink=True)

    os.makedirs(OUT_DIR, exist_ok=True)
    raw_out = os.path.join(extracted_dir, f"raw_{out_glb}")
    bpy.ops.export_scene.gltf(
        filepath=raw_out,
        export_format="GLB",
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_optimize_animation_size=True,
        export_image_format="WEBP",
        export_image_quality=78,
        export_draco_mesh_compression_enable=False,
    )

    final_out = os.path.join(OUT_DIR, out_glb)
    # Run Node meshopt + 1K WebP compression pass to keep every skin < 3 MB
    compress_script = os.path.join(ROOT, "scripts", "optimize-rifle.mjs")
    if os.path.isfile(compress_script):
        subprocess.run(["node", compress_script, raw_out, final_out], check=True)
    else:
        shutil.copy2(raw_out, final_out)

    size_mb = os.path.getsize(final_out) / (1024 * 1024)
    print(f"[done] {out_glb}: {size_mb:.2f} MB")


def main():
    with tempfile.TemporaryDirectory(prefix="cw_mixamo_") as tmp_dir:
        if os.path.isfile(ZIP_PATH):
            with zipfile.ZipFile(ZIP_PATH, "r") as zf:
                zf.extractall(tmp_dir)

        packed = 0
        for fbx_name, glb_name in SKINS:
            skin_path = os.path.join(RAW_DIR, fbx_name)
            if not os.path.isfile(skin_path):
                print(f"[skip] skin not found in raw_assets/: {fbx_name}")
                continue
            print(f"[pack] {fbx_name} -> {glb_name}")
            pack_skin(skin_path, glb_name, tmp_dir)
            packed += 1

        print(f"Finished packing {packed} Mixamo skin(s) into {OUT_DIR}")


if __name__ == "__main__":
    main()
