"""一次性背景匯出。只讀標準輸入中的自製網格，輸出兩個獨立物件的 GLB。"""
import json
import sys

import bpy
from mathutils import Vector


def make_part(payload, stone):
    name = "Brilliant" if stone else "Mount"
    data = payload["vertices"]
    indices = payload["indices"]
    scale = 0.495 if stone else 1.0
    rise = 1.515 if stone else 0.0
    points = []
    normals = []
    for i in range(0, len(data), 6):
        x, y, z, nx, ny, nz = data[i:i + 6]
        # 原型採 Y 向上。建模空間採 Z 向上，匯出時再轉回 Y 向上。
        points.append(Vector((x * scale, -z * scale, y * scale + rise)))
        normals.append(Vector((nx, -nz, ny)))

    faces = []
    for i in range(0, len(indices), 3):
        a, b, c = indices[i:i + 3]
        normal = (points[b] - points[a]).cross(points[c] - points[a])
        if normal.length_squared < 1e-20:
            continue
        if stone and normal.dot(normals[a]) < 0:
            b, c = c, b
        faces.append((a, b, c))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if not stone:
        for polygon in mesh.polygons:
            polygon.use_smooth = True
        # 以面朝向校正各掃掠截面（含戒圈與環箍）的法線方向，並縫合首尾光照。
        for vertex in mesh.vertices:
            index = vertex.index
            if normals[index].dot(vertex.normal) < 0:
                normals[index].negate()
        mesh.normals_split_custom_set_from_vertices(normals)

    material = bpy.data.materials.new("Diamond approximation" if stone else "White gold study")
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.98, 0.99, 1, 1) if stone else (0.94, 0.914, 0.883, 1)
    bsdf.inputs["Roughness"].default_value = 0.025 if stone else 0.13
    bsdf.inputs["Metallic"].default_value = 0 if stone else 1
    if stone:
        bsdf.inputs["IOR"].default_value = 2.42
        bsdf.inputs["Transmission Weight"].default_value = 1
    mesh.materials.append(material)


bpy.ops.wm.read_factory_settings(use_empty=True)
mount, diamond = json.load(sys.stdin)
make_part(mount, False)
make_part(diamond, True)
result = bpy.ops.export_scene.gltf(
    filepath=sys.argv[-1], export_format="GLB", export_yup=True,
    export_animations=False, export_cameras=False, export_lights=False,
    export_normals=True, export_materials="EXPORT", export_extras=False,
    export_copyright="Yongyu Craft - concept study, not for fabrication"
)
if "FINISHED" not in result:
    raise RuntimeError("GLB export did not finish")
