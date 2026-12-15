#!/usr/bin/env python3
"""Independent BIM exchange reader (IfcOpenShell/OCC and pinned buildingSMART XSD).

No JavaScript writer is imported. This validator reads the actual exported files.
BCF schemas are unmodified buildingSMART BCF-XML release_2_1 at the pinned commit.
External BIM application acceptance and engineering approval remain not-run.
"""
import argparse
import csv
import datetime
import hashlib
import importlib.util
import io
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import zipfile


LIMIT = 32 * 1024 * 1024
SCHEMA_COMMIT = "92fdcf4bfaa8f0576e7562730f341fc7781e2065"
SCHEMA_HASHES = {
    "markup.xsd": "15e9af22065870d93ad45431147748adc5b32ef830d6dfe7b4eb10cf5e6c4441",
    "visinfo.xsd": "ab11687511d9595fc136bcec57b4f640f0e8364d913f9b54c8dc267a13c6f247",
    "version.xsd": "bb1d108e349423fef4a69ecc1648797e7e73a18ee994bcdf98f978a6a3adf899",
    "project.xsd": "a1b45e394cadf076209f22ec9f2225039932f580a50cd898c14c4cb9b1c9d5d2",
}
UUID = re.compile(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}\Z")
IFC_GUID = re.compile(r"[0-3][0-9A-Za-z_$]{21}\Z")


def near(actual, expected, label, tolerance=1e-5):
    assert math.isfinite(actual) and math.isclose(actual, expected, abs_tol=tolerance, rel_tol=1e-7), f"{label}: {actual} != {expected}"


def guid(project_id, key):
    """Independent FNV128 implementation preserves the native project's GUID contract."""
    value = 0x6C62272E07BB014262B821756295C58D
    for byte in (str(project_id) + ":" + str(key)).encode("utf-8"):
        value = ((value ^ byte) * 0x1000000000000000000013B) & ((1 << 128) - 1)
    alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"
    result = ""
    for _ in range(22):
        result = alphabet[value & 63] + result
        value >>= 6
    return result


IFC_CLASSES = {"column": "IfcColumn", "beam": "IfcBeam", "foundation": "IfcFooting", "pipe": "IfcPipeSegment", "duct": "IfcDuctSegment", "cabletray": "IfcCableCarrierSegment", "equipment": "IfcBuildingElementProxy", "railing": "IfcRailing", "furniture": "IfcFurniture", "slab": "IfcSlab", "roof": "IfcSlab"}


def legacy_reader():
    spec = importlib.util.spec_from_file_location("building_file_reader", Path(__file__).with_name("validate-building-files.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def property_sets(entity, is_type=False):
    sets = entity.HasPropertySets or () if is_type else [r.RelatingPropertyDefinition for r in entity.IsDefinedBy if r.RelatingPropertyDefinition.is_a("IfcPropertySet")]
    result = {}
    for item in sets:
        if not item.is_a("IfcPropertySet"):
            continue
        assert item.Name not in result, "Duplicate property set " + item.Name
        props = {}
        for prop in item.HasProperties:
            assert prop.is_a("IfcPropertySingleValue") and prop.Name not in props, "Unsupported/duplicate property"
            props[prop.Name] = prop
        result[item.Name] = props
    return result


def quantity_sets(entity):
    result = {}
    for relation in entity.IsDefinedBy:
        item = relation.RelatingPropertyDefinition
        if item.is_a("IfcElementQuantity"):
            assert item.Name not in result, "Duplicate quantity set"
            result[item.Name] = {q.Name: q for q in item.Quantities}
            assert len(result[item.Name]) == len(item.Quantities)
    return result


def validate_properties(entity, expected, is_type=False):
    sets = property_sets(entity, is_type)
    expected_keys = {(p["set"], p["name"]) for p in expected}
    actual_keys = {(name, key) for name, props in sets.items() for key in props if name not in ("TA_InternalIdentity", "TA_InternalRoundtrip", "Pset_StairFlightCommon")}
    assert expected_keys == actual_keys, "Actual IFC property names differ from native metadata"
    known_units = {"m": ("LENGTHUNIT", None, "METRE"), "mm": ("LENGTHUNIT", "MILLI", "METRE"), "cm": ("LENGTHUNIT", "CENTI", "METRE"), "m2": ("AREAUNIT", None, "SQUARE_METRE"), "m²": ("AREAUNIT", None, "SQUARE_METRE"), "m3": ("VOLUMEUNIT", None, "CUBIC_METRE"), "m³": ("VOLUMEUNIT", None, "CUBIC_METRE"), "kg": ("MASSUNIT", "KILO", "GRAM"), "s": ("TIMEUNIT", None, "SECOND"), "K": ("THERMODYNAMICTEMPERATUREUNIT", None, "KELVIN"), "Pa": ("PRESSUREUNIT", None, "PASCAL")}
    for p in expected:
        actual = sets[p["set"]][p["name"]]
        value = actual.NominalValue
        assert value.is_a({"number": "IfcReal", "text": "IfcText", "boolean": "IfcBoolean"}[p["type"]])
        if p["type"] == "number":
            near(value.wrappedValue, p["value"], "IFC typed number " + p["name"])
        else:
            assert value.wrappedValue == p["value"], "IFC typed property value differs"
        description = json.loads(actual.Description) if actual.Description else {"unit": ""}
        assert description["unit"] == p["unit"], "IFC property unit label differs"
        spec = known_units.get(p["unit"]) if p["type"] == "number" else None
        if spec:
            assert actual.Unit and actual.Unit.is_a("IfcSIUnit")
            assert (actual.Unit.UnitType, actual.Unit.Prefix, actual.Unit.Name) == spec
        else:
            assert actual.Unit is None, "Unspecified unit must not imply a physical unit"
    return len(expected)


def validate_classification(entity, expected):
    records = [r.RelatingClassification for r in entity.HasAssociations if r.is_a("IfcRelAssociatesClassification")]
    if expected is None:
        assert not records, "Unexpected classification association"
        return
    assert len(records) == 1
    actual = records[0]
    assert actual.is_a("IfcClassificationReference") and actual.Identification == expected["code"] and (actual.Name or "") == expected["name"]
    assert actual.ReferencedSource.is_a("IfcClassification") and actual.ReferencedSource.Name == expected["system"]


def validate_material_ref(entity, expected):
    records = [r.RelatingMaterial for r in entity.HasAssociations if r.is_a("IfcRelAssociatesMaterial")]
    assert len(records) == (1 if expected is not None else 0), "IFC material association missing or unexpected"
    if records:
        assert records[0].is_a("IfcMaterial") and records[0].Category == expected, "IFC material reference differs"


def source_geometry(element, project):
    """Analytic source profile/placement calculation independent of JavaScript."""
    import numpy as np
    levels = {l["id"]: l for l in project["levels"]}
    buildings = {b["id"]: b for b in project["buildings"]}
    level = levels[element["levelId"]]
    building = buildings[level["buildingId"]]
    g = element["geometry"]
    offset = np.array([building["x"], building["y"], level["elevation"]], dtype=float)
    def area(ring):
        return abs(sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(ring, ring[1:]+ring[:1])))/2
    def perimeter(ring):
        return sum(math.dist(a, b) for a, b in zip(ring, ring[1:]+ring[:1]))
    rotation = np.eye(3)
    if g["kind"] == "box":
        angle = math.radians(g["rotation"])
        rotation = np.array([[math.cos(angle), -math.sin(angle), 0], [math.sin(angle), math.cos(angle), 0], [0, 0, 1]])
        origin = offset + [g["x"], g["y"], g["z"]]
        length = g["height"]
        gross_area = net_area = g["width"]*g["depth"]
        profile_perimeter = 2*(g["width"]+g["depth"])
    elif g["kind"] == "extrusion":
        origin = offset + [0, 0, g["z"]]
        length = g["height"]
        gross_area = area(g["profile"])
        net_area = gross_area - sum(area(h) for h in g["holes"])
        profile_perimeter = perimeter(g["profile"])+sum(perimeter(h) for h in g["holes"])
    else:
        start, end = np.array(g["start"], dtype=float), np.array(g["end"], dtype=float)
        length = float(np.linalg.norm(end-start))
        z = (end-start)/length
        reference = np.array([0, 1, 0] if abs(z[2]) > .99 else [0, 0, 1])
        x = np.cross(reference, z)
        x /= np.linalg.norm(x)
        y = np.cross(z, x)
        rotation = np.column_stack([x, y, z])
        origin = offset + start
        t = g["wallThickness"]
        if g["section"] == "circle":
            r = g["diameter"]/2
            gross_area = math.pi*r*r
            net_area = gross_area-(math.pi*(r-t)**2 if t else 0)
            profile_perimeter = 2*math.pi*r+(2*math.pi*(r-t) if t else 0)
        else:
            width, height = g["width"], g["height"]
            gross_area = width*height
            net_area = gross_area-((width-2*t)*(height-2*t) if t else 0)
            profile_perimeter = 2*(width+height)+(2*(width+height-4*t) if t else 0)
    matrix = np.eye(4)
    matrix[:3, :3] = rotation
    matrix[:3, 3] = origin
    return {"matrix": matrix, "length": length, "grossArea": gross_area, "netArea": net_area, "grossVolume": gross_area*length, "netVolume": net_area*length, "surfaceArea": 2*net_area+profile_perimeter*length}


def validate_authored_profile(item, element, source):
    import ifcopenshell.util.placement
    import numpy as np
    matrix = ifcopenshell.util.placement.get_local_placement(item.ObjectPlacement)
    assert np.allclose(matrix, source["matrix"], rtol=1e-7, atol=1e-7), "IFC actual world placement differs for " + element["id"]
    reps = item.Representation.Representations
    assert len(reps) == 1 and reps[0].RepresentationType == "SweptSolid" and len(reps[0].Items) == 1
    solid = reps[0].Items[0]
    assert solid.is_a("IfcExtrudedAreaSolid")
    near(solid.Depth, source["length"], "IFC actual sweep depth")
    assert np.allclose(ifcopenshell.util.placement.get_axis2placement(solid.Position), np.eye(4), atol=1e-8)
    assert tuple(solid.ExtrudedDirection.DirectionRatios) == (0., 0., 1.)
    profile, g = solid.SweptArea, element["geometry"]
    def curve_points(curve):
        assert curve.is_a("IfcPolyline")
        points = [list(p.Coordinates) for p in curve.Points]
        assert points[0] == points[-1]
        return points[:-1]
    if g["kind"] == "box":
        assert profile.is_a("IfcRectangleProfileDef") and not profile.is_a("IfcRectangleHollowProfileDef")
        near(profile.XDim, g["width"], "IFC rectangle width")
        near(profile.YDim, g["depth"], "IFC rectangle depth")
        assert np.allclose(profile.Position.Location.Coordinates, [g["width"]/2, g["depth"]/2])
    elif g["kind"] == "extrusion":
        assert profile.is_a("IfcArbitraryProfileDefWithVoids" if g["holes"] else "IfcArbitraryClosedProfileDef")
        assert np.allclose(curve_points(profile.OuterCurve), g["profile"])
        actual_holes = list(profile.InnerCurves) if g["holes"] else []
        assert len(actual_holes) == len(g["holes"])
        for actual, expected in zip(actual_holes, g["holes"]):
            assert np.allclose(curve_points(actual), expected)
    else:
        hollow = g["wallThickness"] > 0
        expected_type = "IfcCircle" if g["section"] == "circle" else "IfcRectangle"
        expected_type += "HollowProfileDef" if hollow else "ProfileDef"
        assert profile.is_a() == expected_type, "IFC hollow/solid profile kind differs"
        if g["section"] == "circle":
            near(profile.Radius, g["diameter"]/2, "IFC circle radius")
        else:
            near(profile.XDim, g["width"], "IFC segment width")
            near(profile.YDim, g["height"], "IFC segment height")
        if hollow:
            near(profile.WallThickness, g["wallThickness"], "IFC actual hollow section thickness")
        assert tuple(profile.Position.Location.Coordinates) == (0., 0.)


def validate_ifc(path, expected_project=None, quantity_report=None):
    import ifcopenshell
    import ifcopenshell.geom
    import ifcopenshell.validate
    import ifcopenshell.util.placement
    import ifcopenshell.util.unit
    import ifcopenshell.ifcopenshell_wrapper as wrapper
    import numpy as np
    reader = legacy_reader()
    raw = Path(path).read_bytes()
    assert len(raw) <= LIMIT
    model = ifcopenshell.open(str(path))
    assert model.schema == "IFC4"
    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, logger, express_rules=True)
    assert not logger.statements, json.dumps(logger.statements, default=str, ensure_ascii=False)[:8000]
    near(ifcopenshell.util.unit.calculate_unit_scale(model), 1, "IFC metre unit")
    roots = model.by_type("IfcRoot")
    assert len({r.GlobalId for r in roots}) == len(roots) and all(IFC_GUID.fullmatch(r.GlobalId) for r in roots)
    assert len(model.by_type("IfcProject")) == 1
    project_entity = model.by_type("IfcProject")[0]
    internal = property_sets(project_entity)["TA_InternalRoundtrip"]
    project = json.loads(internal["CanonicalProject"].NominalValue.wrappedValue)
    assert project["schemaVersion"] == 2 and project["bim"]["schemaVersion"] == 1
    if expected_project is not None:
        assert project == expected_project, "Embedded IFC project does not match external source project"
    assert project_entity.GlobalId == guid(project["id"], "project") and project_entity.Name == project["name"]
    stairs = reader.validate_stair_record(project, json.loads(internal["DerivedStairs"].NominalValue.wrappedValue))
    bim = project["bim"]
    levels = {l["id"]: l for l in project["levels"]}
    buildings = {b["id"]: b for b in project["buildings"]}
    source_walls = {v["id"]: v for v in project["walls"]}
    ifc_levels = {v.Name: v for v in model.by_type("IfcBuildingStorey")}
    expected_counts = {"IfcProject": 1, "IfcSite": 1, "IfcBuilding": len(project["buildings"]), "IfcBuildingStorey": len(project["levels"]), "IfcSpace": len(project["spaces"]), "IfcWall": len(project["walls"]), "IfcDoor": sum(o["kind"] == "door" for o in project["openings"]), "IfcWindow": sum(o["kind"] == "window" for o in project["openings"]), "IfcStair": len(stairs["stairs"]), "IfcStairFlight": sum(len(s["flights"]) for s in stairs["stairs"]), "IfcOpeningElement": len(project["openings"])+len(stairs["openings"]), "IfcSlab": len(project["levels"])-len(bim["suppressedDerivedIds"])+sum(len(s["landings"]) for s in stairs["stairs"])}
    for e in bim["elements"]:
        cls = IFC_CLASSES[e["category"]]
        expected_counts[cls] = expected_counts.get(cls, 0)+1
    for cls, count in expected_counts.items():
        assert len(model.by_type(cls)) == count, (cls, len(model.by_type(cls)), count)
    assert len(model.by_type("IfcProduct")) == sum(v for k, v in expected_counts.items() if k != "IfcProject"), "Unexpected or missing IFC product"
    for level in project["levels"]:
        item = ifc_levels[level["id"]]
        assert item.GlobalId == guid(project["id"], "level:"+level["id"])
        assert len(item.Decomposes) == 1 and item.Decomposes[0].RelatingObject.Name == level["buildingId"]
        building = buildings[level["buildingId"]]
        matrix = ifcopenshell.util.placement.get_local_placement(item.ObjectPlacement)
        assert np.allclose(matrix[:3, 3], [building["x"], building["y"], level["elevation"]])

    native_settings = ifcopenshell.geom.settings()
    native_settings.set("iterator-output", wrapper.NATIVE)
    native_settings.set("use-world-coords", True)
    triangle_settings = ifcopenshell.geom.settings()
    triangle_settings.set("use-world-coords", True)
    native_measures = {}
    def measures(item):
        if item.id() not in native_measures:
            # Keep the native shape owner alive while asking OCC for analytic measures.
            shape = ifcopenshell.geom.create_shape(native_settings, item)
            compound = shape.geometry.as_compound()
            assert compound.is_manifold(), "IFC body is not closed/manifold: " + str(item.Tag)
            native_measures[item.id()] = (compound.volume().to_double(), compound.area().to_double())
        return native_measures[item.id()]
    def triangles(item):
        shape = ifcopenshell.geom.create_shape(triangle_settings, item)
        return ([tuple(shape.geometry.verts[i:i+3]) for i in range(0, len(shape.geometry.verts), 3)], [tuple(shape.geometry.faces[i:i+3]) for i in range(0, len(shape.geometry.faces), 3)])
    def qvalue(item, name, prop, expected):
        q = quantity_sets(item)[name][prop]
        near(q[3], expected, "Actual IFC QTO "+name+"."+prop)
    authored_checks = []
    objects = {}
    categories = {}
    expected_quantities = {}
    for s in project["spaces"]:
        item = model.by_guid(guid(project["id"], "space:"+s["id"]))
        objects[s["id"]] = item
        categories[s["id"]] = "space"
        height = levels[s["levelId"]]["height"]-levels[s["levelId"]]["slabThickness"]
        near(measures(item)[0], s["width"]*s["depth"]*height, "IFC actual space volume")
        qvalue(item, "Qto_SpaceBaseQuantities", "NetFloorArea", s["width"]*s["depth"])
        expected_quantities[s["id"]] = {"length": 0, "area": s["width"]*s["depth"], "grossVolume": s["width"]*s["depth"]*height, "netVolume": measures(item)[0]}
    for wall in project["walls"]:
        item = model.by_guid(guid(project["id"], "wall:"+wall["id"]))
        objects[wall["id"]] = item
        categories[wall["id"]] = "wall"
        expected = reader.wall_net_volume(wall, project["openings"])
        near(measures(item)[0], expected, "IFC OCC wall boolean net volume")
        qvalue(item, "Qto_WallBaseQuantities", "NetVolume", expected)
        qvalue(item, "Qto_WallBaseQuantities", "GrossVolume", math.hypot(wall["x2"]-wall["x1"], wall["y2"]-wall["y1"])*wall["height"]*wall["thickness"])
        length = math.hypot(wall["x2"]-wall["x1"], wall["y2"]-wall["y1"])
        expected_quantities[wall["id"]] = {"length": length, "area": expected/wall["thickness"], "grossVolume": length*wall["height"]*wall["thickness"], "netVolume": measures(item)[0]}
    for opening in project["openings"]:
        item = model.by_guid(guid(project["id"], "fill:"+opening["id"]))
        objects[opening["id"]] = item
        categories[opening["id"]] = opening["kind"]
        wall = source_walls[opening["wallId"]]
        near(measures(item)[0], opening["width"]*opening["height"]*min(.05, wall["thickness"]/4), "IFC fill geometry")
        void = model.by_guid(guid(project["id"], "void:"+opening["id"]))
        assert len(void.VoidsElements) == 1 and void.VoidsElements[0].RelatingBuildingElement == objects[wall["id"]]
        assert len(void.HasFillings) == 1 and void.HasFillings[0].RelatedBuildingElement == item
        assert not void.ContainedInStructure
        qvalue(item, "Qto_DoorBaseQuantities" if opening["kind"] == "door" else "Qto_WindowBaseQuantities", "Area", opening["width"]*opening["height"])
        expected_quantities[opening["id"]] = {"length": opening["width"], "area": opening["width"]*opening["height"], "grossVolume": measures(item)[0], "netVolume": measures(item)[0]}
    for level in project["levels"]:
        key = "slab-"+level["id"]
        if key in bim["suppressedDerivedIds"]:
            assert not any(v.Tag == key for v in model.by_type("IfcSlab"))
            continue
        item = model.by_guid(guid(project["id"], key))
        objects[key] = item
        categories[key] = "roof" if item.PredefinedType == "ROOF" else "slab"
        building = buildings[level["buildingId"]]
        holes = [h for h in stairs["openings"] if h["slabId"] == key]
        area = reader.slab_net_area(building, holes)
        near(measures(item)[0], area*level["slabThickness"], "IFC OCC slab actual voids")
        qvalue(item, "Qto_SlabBaseQuantities", "NetArea", area)
        qvalue(item, "Qto_SlabBaseQuantities", "NetVolume", area*level["slabThickness"])
        expected_quantities[key] = {"length": level["slabThickness"], "area": area, "grossVolume": building["width"]*building["depth"]*level["slabThickness"], "netVolume": measures(item)[0]}
    for stair in stairs["stairs"]:
        item = model.by_guid(guid(project["id"], stair["id"]))
        objects[stair["id"]] = item
        categories[stair["id"]] = "stair"
        assert item.Representation is None
        expected_quantities[stair["id"]] = {"length": 0, "area": 0, "grossVolume": 0, "netVolume": 0}
        children = [c for relation in item.IsDecomposedBy for c in relation.RelatedObjects]
        assert {c.Tag for c in children} == {v["id"] for v in stair["flights"]+stair["landings"]}
        for part in stair["flights"]+stair["landings"]:
            actual = model.by_guid(guid(project["id"], part["id"]))
            objects[part["id"]] = actual
            categories[part["id"]] = "stair" if actual.is_a("IfcStairFlight") else "slab"
            vertices, faces = triangles(actual)
            reader.check_stair_part_geometry(vertices, faces, part["boxes"] if "boxes" in part else [part], buildings[stair["buildingId"]], "IFC actual stair")
            measures(actual)
            expected_quantities[part["id"]] = {"length": math.dist(part["start"], part["end"]) if "boxes" in part else part["height"], "area": sum(b["width"]*b["depth"] for b in part["boxes"]) if "boxes" in part else part["width"]*part["depth"], "grossVolume": measures(actual)[0], "netVolume": measures(actual)[0]}
    for element in bim["elements"]:
        item = model.by_guid(guid(project["id"], "bim:"+element["id"]))
        assert item.is_a() == IFC_CLASSES[element["category"]] and item.Tag == element["id"] and item.Name == element["name"] and item.Description == element["description"]
        assert len(item.ContainedInStructure) == 1 and item.ContainedInStructure[0].RelatingStructure == ifc_levels[element["levelId"]]
        objects[element["id"]] = item
        categories[element["id"]] = element["category"]
        source = source_geometry(element, project)
        validate_authored_profile(item, element, source)
        actual_volume, actual_area = measures(item)
        near(actual_volume, source["netVolume"], "IFC analytic OCC net volume "+element["id"])
        near(actual_area, source["surfaceArea"], "IFC analytic OCC surface area "+element["id"])
        expected_quantities[element["id"]] = {"length": source["length"], "area": source["netArea"], "grossVolume": source["grossVolume"], "netVolume": actual_volume, "surfaceArea": actual_area}
        for name, key in (("SweepLength", "length"), ("GrossCrossSectionArea", "grossArea"), ("NetCrossSectionArea", "netArea"), ("GrossVolume", "grossVolume"), ("NetVolume", "netVolume"), ("SurfaceArea", "surfaceArea")):
            qvalue(item, "TA_GeometricQuantities", name, source[key])
        authored_checks.append({"id": element["id"], "ifcClass": item.is_a(), "profile": item.Representation.Representations[0].Items[0].SweptArea.is_a(), "expectedNetVolumeM3": source["netVolume"], "occNetVolumeM3": actual_volume, "occSurfaceAreaM2": actual_area})

    material_sources = {m["id"]: m for m in bim["materials"]}
    assert len(model.by_type("IfcMaterial")) == len(material_sources)
    for item in model.by_type("IfcMaterial"):
        source = material_sources[item.Category]
        assert item.Name == source["name"] and item.Description == source["description"]
        records = list(item.HasProperties)
        assert len(records) == 1 and records[0].Name == "TA_MaterialData"
        props = {v.Name: v for v in records[0].Properties}
        assert props["NativeId"].NominalValue.wrappedValue == source["id"] and props["Color"].NominalValue.wrappedValue == source["color"]
        for field, name in (("density", "MassDensity"), ("unitCost", "UnitCost"), ("carbonFactor", "CarbonFactor")):
            assert (name in props) == (source[field] is not None), "Unknown material data must be omitted"
            if source[field] is not None:
                near(props[name].NominalValue.wrappedValue, source[field], "IFC material "+field)
                if field == "density":
                    assert props[name].NominalValue.is_a("IfcMassDensityMeasure")
        color = item.HasRepresentation[0].Representations[0].Items[0].Styles[0].Styles[0].SurfaceColour
        for actual, expected in zip((color.Red, color.Green, color.Blue), (int(source["color"][i:i+2], 16)/255 for i in (1, 3, 5))):
            near(actual, expected, "IFC material presentation color")
    type_sources = {t["id"]: t for t in bim["types"]}
    actual_types = model.by_type("IfcTypeObject")
    assert {t.Tag for t in actual_types} == set(type_sources)
    property_count = 0
    for item in actual_types:
        source = type_sources[item.Tag]
        assert item.Name == source["name"] and item.Description == source["description"]
        property_count += validate_properties(item, source["properties"], True)
        validate_material_ref(item, source["materialId"])
        validate_classification(item, source["classification"])
    metadata = {v["objectId"]: v for v in bim["assignments"]}
    metadata.update({v["id"]: v for v in bim["elements"]})
    for key, item in objects.items():
        source = metadata.get(key, {})
        source_type = type_sources.get(source.get("typeId"))
        types = list(item.IsTypedBy)
        assert len(types) == (1 if source_type else 0), "Actual IFC type relation differs"
        if types:
            assert types[0].RelatingType.Tag == source_type["id"] and types[0].RelatingType.is_a() == item.is_a()+"Type"
        material = source.get("materialId") or (source_type["materialId"] if source_type else None)
        classification = source.get("classification") or (source_type["classification"] if source_type else None)
        validate_material_ref(item, material)
        validate_classification(item, classification)
        property_count += validate_properties(item, source.get("properties", []))
        identity = property_sets(item)["TA_InternalIdentity"]
        for prop, expected in (("NativeId", key), ("ProjectId", project["id"]), ("Category", categories[key]), ("Phase", source.get("phase", "new")), ("Revision", project["revision"])):
            assert identity[prop].NominalValue.wrappedValue == expected, "IFC identity metadata differs"
    actual_systems = {s.LongName: s for s in model.by_type("IfcDistributionSystem")}
    assert set(actual_systems) == {s["id"] for s in bim["systems"]}
    for source in bim["systems"]:
        item = actual_systems[source["id"]]
        assert item.Name == source["name"] and item.Description == source["description"] and item.ObjectType == source["discipline"]
        expected = {objects[key].GlobalId for key, meta in metadata.items() if meta.get("systemId") == source["id"]}
        actual = {v.GlobalId for relation in item.IsGroupedBy for v in relation.RelatedObjects}
        assert actual == expected, "IFC MEP system grouping differs"
    if quantity_report is not None:
        quantity_rows = {r["id"]: r for r in quantity_report["rows"]}
        assert len(quantity_rows) == len(quantity_report["rows"]) and set(quantity_rows) == set(objects), "Quantity schedule misses or invents objects"
        for key, row in quantity_rows.items():
            source = metadata.get(key, {})
            source_type = type_sources.get(source.get("typeId"))
            material_id = source.get("materialId") or (source_type["materialId"] if source_type else None)
            material = material_sources.get(material_id)
            assert row["typeId"] == source.get("typeId") and row["materialId"] == material_id and row["systemId"] == source.get("systemId")
            assert row["category"] == categories[key] and row["phase"] == source.get("phase", "new") and row["count"] == 1
            for field, expected in expected_quantities[key].items():
                near(row[field], expected, "Schedule actual geometry "+key+"."+field)
            physical = categories[key] != "space" and objects[key].Representation is not None and source.get("phase", "new") != "demolished"
            assert row["physical"] == physical, "Nonphysical or demolished element included in quantity totals"
            volume = expected_quantities[key]["netVolume"]
            expected_mass = volume*material["density"] if physical and material and material["density"] is not None else None
            expected_cost = volume*material["unitCost"] if physical and material and material["unitCost"] is not None else None
            expected_carbon = expected_mass*material["carbonFactor"] if expected_mass is not None and material["carbonFactor"] is not None else None
            for field, expected in (("mass", expected_mass), ("cost", expected_cost), ("carbon", expected_carbon)):
                if expected is None:
                    assert row[field] is None, "Unknown material coefficient must remain unknown"
                else:
                    near(row[field], expected, "Schedule explicit material coefficient "+field)
        rows = list(quantity_rows.values())
        physical = [r for r in rows if r["physical"]]
        totals = quantity_report["totals"]
        assert totals["count"] == len(rows) and totals["physicalCount"] == len(physical)
        for field, expected in (("netVolume", sum(r["netVolume"] for r in physical)), ("spaceArea", sum(r["area"] for r in rows if r["category"] == "space")), ("knownMass", sum(r["mass"] or 0 for r in physical)), ("knownCost", sum(r["cost"] or 0 for r in physical)), ("knownCarbon", sum(r["carbon"] or 0 for r in physical))):
            near(totals[field], expected, "Schedule physical totals "+field)
        for field, value in (("unpricedCount", "cost"), ("unknownMassCount", "mass"), ("unknownCarbonCount", "carbon")):
            assert totals[field] == sum(r[value] is None for r in physical)
        assert quantity_report["currency"] == bim["settings"]["currency"]
    report = {"status": "passed", "reader": "IfcOpenShell", "readerVersion": ifcopenshell.version, "schema": "IFC4", "schemaErrors": 0, "sourceBinding": "external-project" if expected_project is not None else "embedded-source-independently-checked", "actualNativeOCCBodies": len(native_measures), "occMeasures": "native OpenCascade analytic volume and surface area; not display tessellation", "authoredGeometryChecks": authored_checks, "wallBooleanChecks": len(project["walls"]), "slabBooleanChecks": len(project["levels"])-len(bim["suppressedDerivedIds"]), "materials": len(material_sources), "typeObjects": len(actual_types), "typedProperties": property_count, "systems": len(actual_systems), "counts": expected_counts, "quantitySchedule": "passed" if quantity_report is not None else "not-run", "sha256": hashlib.sha256(raw).hexdigest(), "professionalApplicationAcceptance": "not-run"}
    return report, project, {r.GlobalId for r in model.by_type("IfcProduct")}


def validate_bcf(path, ifc_guids=None, schemas_dir=None):
    from lxml import etree
    directory = Path(schemas_dir) if schemas_dir else Path(__file__).resolve().parents[1] / "tests/fixtures/bcf-2.1"
    schemas = {}
    parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True, huge_tree=False)
    for name, expected in SCHEMA_HASHES.items():
        content = (directory / name).read_bytes()
        assert hashlib.sha256(content).hexdigest() == expected, "Official BCF schema changed: " + name
        schemas[name] = etree.XMLSchema(etree.fromstring(content, parser=parser))
    raw = Path(path).read_bytes()
    assert len(raw) <= LIMIT, "BCF compressed size limit exceeded"
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        infos = archive.infolist()
        assert len(infos) <= 2048 and len({i.filename for i in infos}) == len(infos), "BCF duplicate files or count limit"
        assert sum(i.file_size for i in infos) <= LIMIT, "BCF expanded size limit exceeded"
        files = {}
        for info in infos:
            name = info.filename
            assert len(name) <= 240 and not name.startswith("/") and "\\" not in name and "\0" not in name
            parts = name.rstrip("/").split("/")
            assert all(p not in ("", ".", "..") and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", p) for p in parts), "Unsafe BCF path"
            assert not info.flag_bits & 1 and (info.external_attr >> 16) & 0xF000 != 0xA000, "Encrypted or symlink BCF entry"
            assert info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            if not info.is_dir():
                files[name] = archive.read(info)
        assert archive.testzip() is None, "BCF ZIP CRC failed"

    def read_xml(name, schema):
        content = files[name]
        assert len(content) <= 4 * 1024 * 1024 and b"<!DOCTYPE" not in content.upper() and b"<!ENTITY" not in content.upper(), "BCF XML external declarations forbidden"
        tree = etree.fromstring(content, parser=parser)
        schemas[schema].assertValid(tree)
        return tree

    version = read_xml("bcf.version", "version.xsd")
    assert version.get("VersionId") == "2.1", "Only BCF 2.1 is supported"
    if "project.bcfp" in files:
        read_xml("project.bcfp", "project.xsd")
    markups = sorted(name for name in files if name.endswith("/markup.bcf"))
    assert len(markups) <= 500
    topics, viewpoints, comments, selections = set(), set(), set(), []
    for name in markups:
        folder = name.rsplit("/", 1)[0]
        assert UUID.fullmatch(folder), "BCF topic directory must be a UUID"
        tree = read_xml(name, "markup.xsd")
        topic = tree.find("Topic")
        topic_id = topic.get("Guid")
        assert topic_id.lower() == folder.lower() and topic_id.lower() not in topics
        topics.add(topic_id.lower())
        assert topic.findtext("Title", "").strip() and topic.findtext("CreationAuthor", "").strip(), "BCF title/author required"
        topic_views = set()
        for view in tree.findall("Viewpoints"):
            view_id = view.get("Guid")
            assert UUID.fullmatch(view_id) and view_id.lower() not in viewpoints
            viewpoints.add(view_id.lower())
            topic_views.add(view_id.lower())
            filename = view.findtext("Viewpoint")
            assert filename and "/" not in filename and "\\" not in filename
            visual = read_xml(folder + "/" + filename, "visinfo.xsd")
            assert visual.get("Guid").lower() == view_id.lower()
            for component in visual.findall("./Components/Selection/Component"):
                key = component.get("IfcGuid", "")
                assert IFC_GUID.fullmatch(key), "Invalid compressed IFC GUID"
                if ifc_guids is not None:
                    assert key in ifc_guids, "BCF selection has no actual IFC element: " + key
                selections.append(key)
            cameras = visual.findall("OrthogonalCamera") + visual.findall("PerspectiveCamera")
            assert len(cameras) == 1, "BCF needs one usable camera"
            camera = cameras[0]
            vectors = []
            for tag in ("CameraViewPoint", "CameraDirection", "CameraUpVector"):
                element = camera.find(tag)
                values = [float(element.findtext(axis)) for axis in ("X", "Y", "Z")]
                assert all(math.isfinite(v) and abs(v) <= 1e8 for v in values)
                vectors.append(values)
            direction, up = vectors[1:]
            near(math.sqrt(sum(v*v for v in direction)), 1, "BCF camera direction unit length")
            near(math.sqrt(sum(v*v for v in up)), 1, "BCF camera up unit length")
            near(sum(a*b for a, b in zip(direction, up)), 0, "BCF camera orthogonality")
            scale = camera.findtext("ViewToWorldScale")
            if scale is not None:
                assert 0 < float(scale) <= 1e8
            snapshot = view.findtext("Snapshot")
            if snapshot:
                assert "/" not in snapshot and "\\" not in snapshot and folder + "/" + snapshot in files
                data = files[folder + "/" + snapshot]
                assert data.startswith(b"\x89PNG\r\n\x1a\n") or data.startswith(b"\xff\xd8\xff"), "BCF snapshot is not PNG/JPEG"
        for comment in tree.findall("Comment"):
            comment_id = comment.get("Guid")
            assert UUID.fullmatch(comment_id) and comment_id.lower() not in comments
            comments.add(comment_id.lower())
            assert comment.findtext("Author", "").strip() and comment.findtext("Comment", "").strip()
            view = comment.find("Viewpoint")
            if view is not None:
                assert view.get("Guid").lower() in topic_views, "BCF comment references a missing viewpoint"
    return {"status": "passed", "version": "2.1", "schemaValidation": "lxml + official buildingSMART XSD", "schemaCommit": SCHEMA_COMMIT, "schemaSHA256": SCHEMA_HASHES, "topics": len(topics), "viewpoints": len(viewpoints), "comments": len(comments), "selectedComponents": len(selections), "ifcReferenceValidation": "passed" if ifc_guids is not None else "not-run", "zipSHA256": hashlib.sha256(raw).hexdigest(), "professionalApplicationAcceptance": "not-run"}


def read_delivery(path):
    raw = Path(path).read_bytes()
    assert len(raw) <= LIMIT, "Delivery compressed size limit exceeded"
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        infos = archive.infolist()
        assert len(infos) <= 2048 and len({i.filename for i in infos}) == len(infos)
        assert sum(i.file_size for i in infos) <= LIMIT, "Delivery expanded size limit exceeded"
        files = {}
        for info in infos:
            name = info.filename
            assert len(name) <= 240 and not name.startswith("/") and "\\" not in name and "\0" not in name
            assert all(p not in ("", ".", "..") and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", p) for p in name.rstrip("/").split("/"))
            assert not info.flag_bits & 1 and (info.external_attr >> 16) & 0xF000 != 0xA000
            if not info.is_dir():
                files[name] = archive.read(info)
        assert archive.testzip() is None
    manifest = json.loads(files["manifest.json"])
    assert manifest["kind"] == "tensorarchitect-bim-delivery" and manifest["engineeringApproved"] is False
    names = [f["name"] for f in manifest["files"]]
    assert len(names) == len(set(names)) and set(names) == set(files)-{"manifest.json"}
    for record in manifest["files"]:
        data = files[record["name"]]
        assert len(data) == record["sizeBytes"] and hashlib.sha256(data).hexdigest() == record["sha256"], "Delivery file hash differs: " + record["name"]
    required = {"project.tensorarchitect-building.json", "model.ifc", "issues.bcfzip", "quantities.csv", "schedule.csv", "quantities.json", "ifc-guid-registry.json", "stair-geometry.json", "model.obj", "README.txt", "BIM-drawings-index.json"}
    assert required <= set(files), "Incomplete BIM delivery"
    project = json.loads(files["project.tensorarchitect-building.json"])
    assert manifest["projectId"] == project["id"] and manifest["revision"] == project["revision"]
    return files, project, {"zipSHA256": hashlib.sha256(raw).hexdigest(), "files": len(files), "zipCRC": "passed", "fileSHA256": "passed"}


def validate_schedules(files, project, registry, quantities):
    expected_rows = {r["id"]: r for r in quantities["rows"]}
    def read(name):
        rows = list(csv.reader(io.StringIO(files[name].decode("utf-8-sig"))))
        assert len(rows) == len(expected_rows)+1 and len({r[0] for r in rows[1:]}) == len(expected_rows)
        assert {r[0] for r in rows[1:]} == set(expected_rows)
        return rows
    def csv_text(value):
        result = "" if value is None else str(value)
        return "'"+result if isinstance(value, str) and result[:1] in ("=", "+", "-", "@", "\t", "\r") else result
    values = read("quantities.csv")
    assert len(values[0]) == 17 and values[0][0] == "ID" and values[0][9] == "长度 m"
    for row in values[1:]:
        expected = expected_rows[row[0]]
        assert len(row) == 17
        for index, key in enumerate(("id", "name", "category", "discipline", "levelId", "typeId", "materialId", "phase")):
            assert row[index] == csv_text(expected[key]), "CSV object metadata differs"
        assert row[8] == str(expected["physical"]).lower()
        for index, key in enumerate(("length", "area", "grossVolume", "netVolume", "surfaceArea", "mass", "cost", "carbon"), 9):
            if expected[key] is None:
                assert row[index] == "", "CSV must preserve unknown coefficient result"
            else:
                near(float(row[index]), expected[key], "CSV quantity "+key)
    assert all(len(row) == len(values[0]) for row in values)
    schedule = read("schedule.csv")
    assert len(schedule[0]) == 15
    reg = {r["objectId"]: r for r in registry}
    meta = {v["objectId"]: v for v in project["bim"]["assignments"]}
    meta.update({v["id"]: v for v in project["bim"]["elements"]})
    types = {v["id"]: v for v in project["bim"]["types"]}
    for row in schedule[1:]:
        source = meta.get(row[0], {})
        source_type = types.get(source.get("typeId"))
        q = expected_rows[row[0]]
        expected = [q["id"], q["name"], reg[q["id"]]["ifcClass"], q["category"], q["discipline"], q["levelId"], q["typeId"], q["materialId"], q["systemId"], q["phase"]]
        assert row[:10] == [csv_text(v) for v in expected]
        classification = source.get("classification") or (source_type["classification"] if source_type else None)
        assert row[11:14] == [csv_text(classification[k]) if classification else "" for k in ("system", "code", "name")]
        properties = {(v["set"], v["name"]): v for v in source_type["properties"]} if source_type else {}
        properties.update({(v["set"], v["name"]): v for v in source.get("properties", [])})
        assert json.loads(row[14]) == list(properties.values()), "CSV effective typed properties differ"
    return {"status": "passed", "rows": len(expected_rows), "csvFiles": 2, "nativeAndIFCBinding": "passed", "unknownCoefficients": "preserved"}


def room_pages(files, project, index, expected_key=None):
    path = Path(__file__).parent / "project-acceptance" / "room_drawing_reader.py"
    spec = importlib.util.spec_from_file_location("room_drawing_reader", path)
    reader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reader)
    return reader.validate_room_pages(files, project, index, expected_key)


def validate_drawings(files, project, registry):
    from lxml import etree
    import ezdxf
    index = json.loads(files["BIM-drawings-index.json"])
    assert index["format"] == "tensorarchitect-bim-drawings" and index["projectId"] == project["id"] and index["projectRevision"] == project["revision"]
    assert index["units"] == "mm" and index["worldUnits"] == "m" and index["projection"] == "wireframe-no-hidden-line-removal"
    coordination, room_reports = room_pages(files, project, index)
    assert len(coordination) == len(project["levels"])+4*len({l["buildingId"] for l in project["levels"]})
    valid_ids = {r["objectId"] for r in registry}
    parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
    ns = {"s": "http://www.w3.org/2000/svg"}
    lines_checked = 0
    for sheet in coordination:
        svg = etree.fromstring(files[sheet["svg"]], parser)
        assert svg.get("width") == "420mm" and svg.get("height") == "297mm" and svg.get("viewBox") == "0 0 420 297"
        near(float(svg.get("data-scale")), sheet["scale"], "BIM SVG paper scale")
        metadata = json.loads(svg.find("s:metadata", ns).text)
        assert metadata["bounds"] == sheet["bounds"] and metadata["objectIds"] == sheet["objectIds"] and metadata["projection"] == index["projection"]
        assert set(sheet["objectIds"]) <= valid_ids
        doc = ezdxf.read(io.StringIO(files[sheet["dxf"]].decode("utf-8")))
        audit = doc.audit()
        assert not audit.errors and not audit.fixes, "BIM DXF audit failed"
        assert doc.header["$INSUNITS"] == 4, "BIM DXF must be millimetres"
        actual_lines = []
        for entity in doc.modelspace():
            assert entity.has_xdata("TA_BIM"), "BIM DXF loses native object identity"
            attrs = dict(str(t.value).split("=", 1) for t in entity.get_xdata("TA_BIM") if t.code == 1000)
            assert attrs["projectId"] == project["id"] and attrs["viewId"] == sheet["id"] and attrs["objectId"] in valid_ids
            near(float(attrs["scale"]), sheet["scale"], "DXF linked paper scale")
            assert attrs["projection"] == index["projection"]
            if entity.dxftype() == "LINE" and attrs["role"] not in ("dimension", "drawing-header"):
                near(entity.dxf.start.z, 0, "2D BIM DXF start plane")
                near(entity.dxf.end.z, 0, "2D BIM DXF end plane")
                actual_lines.append((attrs, list(entity.dxf.start)[:2], list(entity.dxf.end)[:2]))
        svg_lines = svg.findall(".//s:g[@id='bim-model-geometry']/s:line", ns)
        assert len(svg_lines) == len(actual_lines) and svg_lines
        lower, upper = sheet["bounds"]["min"], sheet["bounds"]["max"]
        factor = 1000/sheet["scale"]
        origin = [25+(362-(upper[0]-lower[0])*factor)/2, 43+(187-(upper[1]-lower[1])*factor)/2]
        for element, (attrs, a, b) in zip(svg_lines, actual_lines):
            assert element.get("data-object-id") == attrs["objectId"] and element.get("data-role") == attrs["role"]
            for point, xattr, yattr in ((a, "x1", "y1"), (b, "x2", "y2")):
                world = [lower[0]+(float(element.get(xattr))-origin[0])/factor, upper[1]-(float(element.get(yattr))-origin[1])/factor]
                for actual, expected in zip(point, world):
                    near(actual, expected*1000, "SVG paper-to-DXF model mm", tolerance=max(1e-4, sheet["scale"]*1e-7))
            lines_checked += 1
    return {"status": "passed", "sheets": len(index["sheets"]), "svgFiles": len(index["sheets"]), "dxfFiles": len(index["sheets"]), "crossFormatLines": lines_checked, "roomPages": room_reports, "reader": "lxml + ezdxf", "readerVersion": ezdxf.__version__, "paper": "A3 at declared actual scale", "dxfUnits": "mm", "nativeObjectIdentity": "passed", "projection": index["projection"], "professionalApplicationAcceptance": "not-run"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path)
    parser.add_argument("--bcf", type=Path)
    parser.add_argument("--ifc", type=Path)
    parser.add_argument("--project", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--import-output", type=Path)
    parser.add_argument("--schemas", type=Path)
    args = parser.parse_args()
    try:
        if not args.zip and not args.bcf and not args.ifc:
            parser.error("Provide --zip or --bcf and/or --ifc")
        report = {"kind": "independent-bim-exchange-validation", "schemaVersion": 1, "status": "passed", "engineeringApproved": False, "executedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}
        imported = None
        if args.zip:
            assert not args.ifc and not args.bcf and not args.project, "Use --zip separately from individual input files"
            files, project, integrity = read_delivery(args.zip)
            report.update(integrity)
            with tempfile.TemporaryDirectory(prefix="tensorarchitect-bim-validate-") as directory:
                folder = Path(directory)
                (folder / "model.ifc").write_bytes(files["model.ifc"])
                (folder / "issues.bcfzip").write_bytes(files["issues.bcfzip"])
                quantities = json.loads(files["quantities.json"])
                report["ifc"], imported, ids = validate_ifc(folder / "model.ifc", project, quantities)
                report["bcf"] = validate_bcf(folder / "issues.bcfzip", ids, args.schemas)
                registry = json.loads(files["ifc-guid-registry.json"])
                assert len({r["objectId"] for r in registry}) == len(registry)
                assert all(r["ifcGuid"] in ids or r["ifcGuid"] == guid(project["id"], "project") for r in registry), "GUID schedule references missing IFC product"
                legacy_reader().validate_stair_record(project, json.loads(files["stair-geometry.json"]))
                report["schedules"] = validate_schedules(files, project, registry, quantities)
                report["drawings"] = validate_drawings(files, project, registry)
        else:
            ids = None
            if args.ifc:
                expected = json.loads(args.project.read_text(encoding="utf-8")) if args.project else None
                report["ifc"], imported, ids = validate_ifc(args.ifc, expected)
            if args.bcf:
                report["bcf"] = validate_bcf(args.bcf, ids, args.schemas)
        if args.import_output:
            assert imported is not None, "--import-output requires a validated IFC input"
            args.import_output.write_text(json.dumps(imported, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        if args.output:
            args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report, ensure_ascii=False))
        return 0
    except Exception as error:
        print(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
