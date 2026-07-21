#!/usr/bin/env python3
"""Author the deep TaxMachine ObjectSculptSpec from the starter skeleton."""
import copy, json

spec = json.load(open("object-sculpt-spec.json"))
COMP_TMPL = copy.deepcopy(spec["componentTree"][0])
MAT_TMPL = copy.deepcopy(spec["materials"][0])

# ---------------------------------------------------------------- helpers
def comp(cid, name, level, role, primitive, material, pos, scale,
         rot=(0, 0, 0), importance=0.7, confidence=0.7, local=None, evidence=None):
    c = copy.deepcopy(COMP_TMPL)
    c.update(id=cid, name=name, level=level, role=role, primitive=primitive,
             importance=importance, confidence=confidence, parent=None,
             attachment=None, material=material, materialLayers=[material],
             fidelityTier=level)
    c["transform"] = {"position": list(pos), "rotation": list(rot), "scale": list(scale)}
    c["dimensions"] = {"width": scale[0], "height": scale[1], "depth": scale[2],
                       "units": "relative", "confidence": confidence}
    c["evidenceRefs"] = evidence or ["full-object"]
    c["localFeatures"] = local or []
    c["details"] = []
    ap = c["actionProfile"]
    ap["collider"]["type"] = "box"
    return c

def mat(mid, name, dominant, secondary, rough_base, rough_var, metal, mtype="standard",
        dirt=0.0, extra=None):
    m = copy.deepcopy(MAT_TMPL)
    m.update(id=mid, name=name, type=mtype, baseColor=dominant, color=dominant)
    m["albedo"] = {"dominant": dominant, "secondary": secondary,
                   "samplingNotes": "Image-observed local color zones, not one averaged color."}
    m["colorVariation"] = {"palette": [dominant] + secondary, "pattern": "mottled",
                           "amplitude": 0.12, "heightCorrelation": 0.3}
    m["roughness"] = {"base": rough_base, "variation": rough_var,
                      "map": "independent-procedural-height-derived-field",
                      "localResponse": "higher roughness in cavities, lower on worn edges"}
    m["metalness"] = {"base": metal, "variation": 0.0}
    m["textureResolution"] = 2048
    m["dirt"] = {"amount": dirt, "cavityBias": dirt * 1.5, "color": "#2F2A22"}
    if extra:
        m.update(extra)
    return m

def feat(fid, desc):
    return {"id": fid, "description": desc}

# ---------------------------------------------------------------- materials
spec["materials"] = [
    mat("cream-plastic", "Cream ABS housing", "#E7E1D2",
        ["#D7CFBB", "#F1ECDF"], 0.55, 0.14, 0.0, dirt=0.10),
    mat("chrome-steel", "Polished chrome hardware", "#C7CCD2",
        ["#9AA2AC", "#EDEFF2"], 0.16, 0.10, 1.0),
    mat("dark-rubber", "Matte platen / recess rubber", "#26241F",
        ["#1A1915", "#332F28"], 0.82, 0.10, 0.0),
    mat("printed-paper", "Fax paper stock", "#F3F0E8",
        ["#E6E1D4", "#FBF9F3"], 0.90, 0.06, 0.0),
    mat("lcd-glass", "Backlit LCD panel", "#95A48C",
        ["#7C8C74", "#B7C4AE"], 0.28, 0.08, 0.0,
        extra={"emissive": "#6f8168", "emissiveIntensity": 0.5}),
    mat("cloth-ribbon", "Red/black inked ribbon", "#8C2B2B",
        ["#5A1D1D", "#222020"], 0.95, 0.06, 0.0),
]

# ---------------------------------------------------------------- components
C = []
# MACRO
C.append(comp("body", "Body chassis", "macro", "body", "box", "cream-plastic",
              (0, 1.5, 0), (13.0, 3.0, 9.0), importance=1.0, confidence=0.8,
              local=[feat("body/chrome-trim-line", "polished chrome strip wrapping lower edge")]))
C.append(comp("back-deck", "Carriage riser deck", "macro", "housing", "box", "cream-plastic",
              (0, 3.3, -3.0), (12.6, 1.6, 2.8), importance=0.8, confidence=0.7))
C.append(comp("keyboard-deck", "Keyboard deck", "macro", "housing", "box", "cream-plastic",
              (0, 3.0, 1.7), (10.6, 0.7, 5.4), rot=(-0.10, 0, 0), importance=0.85, confidence=0.7))
C.append(comp("control-panel", "Front control panel", "macro", "panel", "box", "cream-plastic",
              (0, 3.5, -0.9), (11.6, 1.4, 1.9), rot=(-0.30, 0, 0), importance=0.8, confidence=0.7))
# MESO
C.append(comp("platen", "Platen roller", "meso", "roller", "cylinder", "dark-rubber",
              (0, 4.5, -3.4), (1.4, 11.8, 1.4), rot=(0, 0, 1.5708), importance=0.85, confidence=0.7))
C.append(comp("left-knob", "Left platen knob", "meso", "knob", "cylinder", "cream-plastic",
              (-6.6, 4.5, -3.4), (1.9, 0.9, 1.9), rot=(0, 0, 1.5708), importance=0.7))
C.append(comp("right-knob", "Right platen knob", "meso", "knob", "cylinder", "cream-plastic",
              (6.6, 4.5, -3.4), (1.9, 0.9, 1.9), rot=(0, 0, 1.5708), importance=0.7))
C.append(comp("paper-bail", "Paper bail rod", "meso", "rod", "cylinder", "chrome-steel",
              (0, 4.95, -2.7), (0.28, 11.0, 0.28), rot=(0, 0, 1.5708), importance=0.55))
C.append(comp("carriage-return-lever", "Carriage return lever", "meso", "lever", "cylinder",
              "chrome-steel", (-6.9, 4.7, -2.6), (0.30, 2.6, 0.30), rot=(0, 0, 0.5), importance=0.6))
C.append(comp("type-basket", "Type-bar basket", "meso", "mechanism", "box", "dark-rubber",
              (0, 3.95, -2.2), (4.2, 1.0, 1.6), importance=0.6,
              local=[feat("type-basket/segment", "curved dark type-bar segment opening")]))
C.append(comp("lcd-screen", "LCD display", "meso", "display", "box", "lcd-glass",
              (0, 3.78, -0.30), (3.6, 0.9, 0.16), rot=(-0.30, 0, 0), importance=0.75,
              local=[feat("lcd-screen/segments", "dark segmented text: SENDING PAGE 1/3")]))
C.append(comp("fax-button-plate", "FAX button plate", "meso", "panel", "box", "cream-plastic",
              (-4.2, 3.70, -0.40), (2.6, 0.7, 0.14), rot=(-0.30, 0, 0), importance=0.55))
C.append(comp("mode-button-plate", "Mode button plate", "meso", "panel", "box", "cream-plastic",
              (4.2, 3.70, -0.40), (2.8, 0.7, 0.14), rot=(-0.30, 0, 0), importance=0.55))
C.append(comp("key-well", "Recessed key well", "meso", "recess", "box", "dark-rubber",
              (0, 3.02, 1.7), (9.6, 0.3, 4.4), rot=(-0.10, 0, 0), importance=0.6))
C.append(comp("space-bar", "Space bar", "meso", "key", "box", "cream-plastic",
              (0, 3.28, 3.7), (5.0, 0.32, 0.75), rot=(-0.10, 0, 0), importance=0.55))
C.append(comp("chrome-base-trim", "Chrome base trim", "meso", "trim", "box", "chrome-steel",
              (0, 0.32, 0), (13.25, 0.42, 9.25), importance=0.55))
C.append(comp("royal-logo-plate", "ROYAL logo plate", "meso", "decal", "box", "cream-plastic",
              (4.2, 3.05, -3.1), (2.4, 0.05, 1.0), rot=(0, 0, 0), importance=0.5,
              local=[feat("royal-logo-plate/wordmark", "ROYAL / TELESCRIBE wordmark decal")]))
C.append(comp("paper-in", "Feed paper sheet", "meso", "paper", "box", "printed-paper",
              (0, 6.1, -3.9), (7.0, 0.04, 5.4), rot=(-0.5, 0, 0), importance=0.6))
C.append(comp("paper-out", "Output paper sheet", "meso", "paper", "box", "printed-paper",
              (5.0, 0.18, 5.4), (5.0, 0.04, 4.0), rot=(-1.45, 0, 0.05), importance=0.55))
for fid, x, z in [("foot-fl", -5.6, 3.9), ("foot-fr", 5.6, 3.9),
                  ("foot-bl", -5.6, -3.9), ("foot-br", 5.6, -3.9)]:
    C.append(comp(fid, f"Ball foot {fid[-2:]}", "meso", "foot", "sphere", "chrome-steel",
                  (x, 0.05, z), (0.9, 0.9, 0.9), importance=0.4))
# MICRO (feature groups: components carrying localFeatures)
C.append(comp("keycap-field", "Keycap grid", "micro", "keys", "cylinder", "cream-plastic",
              (0, 3.35, 1.9), (0.6, 0.35, 0.6), rot=(-0.10, 0, 0), importance=0.9, confidence=0.6,
              local=[feat("keycap-field/legends", "dark QWERTY glyphs on round caps"),
                     feat("keycap-field/wear", "grime smudges on worn caps")]))
C.append(comp("panel-buttons", "Panel button cluster", "micro", "buttons", "box", "cream-plastic",
              (0, 3.72, -0.40), (0.55, 0.28, 0.14), rot=(-0.30, 0, 0), importance=0.6,
              local=[feat("panel-buttons/labels", "SEND RECEIVE DIAL / STATUS CONFIRM MODE labels")]))
C.append(comp("left-knob-grip", "Left knob grip ring", "micro", "groove", "torus", "dark-rubber",
              (-6.9, 4.5, -3.4), (2.0, 2.0, 0.5), rot=(0, 1.5708, 0), importance=0.4,
              local=[feat("left-knob-grip/grooves", "concentric grip grooves")]))
C.append(comp("right-knob-grip", "Right knob grip ring", "micro", "groove", "torus", "dark-rubber",
              (6.9, 4.5, -3.4), (2.0, 2.0, 0.5), rot=(0, 1.5708, 0), importance=0.4,
              local=[feat("right-knob-grip/grooves", "concentric grip grooves")]))
C.append(comp("ribbon", "Ink ribbon", "micro", "ribbon", "box", "cloth-ribbon",
              (0, 4.0, -2.05), (3.4, 0.12, 0.3), importance=0.45,
              local=[feat("ribbon/red-black", "red-over-black inked fabric ribbon")]))
spec["componentTree"] = C

# ---------------------------------------------------------------- repetition systems
spec["repetitionSystems"] = [
    {"id": "keys", "name": "Keyboard keycap grid", "element": "keycap-field",
     "count": 46, "layout": "staggered-grid", "rows": 4, "instanced": True,
     "spacing": [1.02, 0.0, 1.02], "jitter": 0.02,
     "notes": "4 staggered rows of round cream caps with dark legends; instance via InstancedMesh."},
    {"id": "panel-buttons", "name": "Control-panel button clusters", "element": "panel-buttons",
     "count": 6, "layout": "two-triplets", "instanced": True, "spacing": [0.95, 0, 0],
     "notes": "FAX SEND/RECEIVE/DIAL cluster left of LCD, POWER/STATUS/MODE cluster right."},
]

# ---------------------------------------------------------------- feature review targets
def frt(fid, name, tier, passes, comps, score=0.75):
    return {"id": fid, "name": name, "tier": tier, "passIds": passes,
            "minimumScore": score, "mustPass": tier == "critical",
            "componentRefs": comps, "evidenceRefs": ["full-object"]}
spec["featureReviewTargets"] = [
    frt("overall-form", "Overall silhouette + proportions", "critical",
        ["blockout"], ["body", "back-deck", "keyboard-deck", "control-panel"], 0.8),
    frt("carriage-platen-system", "Carriage / platen / knob system", "critical",
        ["structural-pass", "form-refinement"], ["platen", "left-knob", "right-knob", "paper-bail"], 0.75),
    frt("keyboard-key-grid", "Keyboard keycap grid", "critical",
        ["structural-pass", "form-refinement"], ["keycap-field", "key-well", "space-bar"], 0.75),
    frt("control-panel-lcd", "Control panel + LCD + buttons", "important",
        ["form-refinement"], ["control-panel", "lcd-screen", "panel-buttons"], 0.7),
    frt("cream-plastic-lookdev", "Cream plastic surface response", "critical",
        ["material-pass", "surface-pass"], ["body", "keyboard-deck"], 0.75),
    frt("chrome-hardware-lookdev", "Chrome hardware response", "important",
        ["material-pass"], ["chrome-base-trim", "paper-bail", "foot-fl"], 0.7),
    frt("studio-lighting", "Studio key/fill/rim + contact shadow", "important",
        ["lighting-pass"], ["body"], 0.7),
]

# ---------------------------------------------------------------- quality targets / lookdev
spec["qualityTargets"]["targetFidelity"] = 0.8
spec["qualityTargets"]["mustMatch"] = [
    "cream rounded chassis with chrome base trim and 4 ball feet",
    "carriage with dark platen roller, two cream knobs, chrome paper bail",
    "4-row round-key QWERTY grid + wide space bar",
    "recessed front panel with green LCD flanked by two 3-button clusters",
    "two curling printed paper sheets (top feed + bottom output)",
]
spec["qualityTargets"]["niceToHave"] = ["legible key legends", "ROYAL wordmark", "ribbon red/black split"]
spec["qualityTargets"]["reviewViewpoints"] = [
    "hero-three-quarter", "front-orthographic", "top-down", "left-profile",
]
spec["lookDevTargets"] = {
    "qualityPriority": "reference-fidelity",
    "materialPass": {
        "minimumTextureResolution": 1024,
        "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"],
        "referencePbrExtraction": {"requiredWhenSourceImagePresent": False, "targetThreshold": 0.7,
                                   "note": "Single AI-generated ref; procedural PBR used, extraction optional."},
    },
    "lightingPass": {"model": "studio softbox key + fill + rim on seamless sweep"},
    "screenshotReview": {"threshold": 0.7, "views": ["hero-three-quarter", "front-orthographic"]},
}
spec["lightingFromPhoto"] = [
    "Key light: large soft softbox upper-front-left (~35 deg azimuth, 45 deg elevation), soft speculars on chrome and cream.",
    "Fill light: broad low-intensity front-right fill lifting shadow side, keeps cream in mid values.",
    "Rim light: subtle cool rim from back-left separating carriage from the seamless background.",
    "Exposure + tone mapping: neutral exposure with ACES filmic tone mapping, white background not clipped.",
    "Contact shadow: soft grounded contact shadow / ambient occlusion pool directly under the chassis and feet.",
]

# ---------------------------------------------------------------- assessment cleanups (strict)
psa = spec["preSpecAssessment"]
psa["unknownsToResolveBeforeImplementation"] = []   # resolved -> moved to assumptions/risks
psa["complexity"]["scores"] = {
    "silhouetteComplexity": 2, "componentCount": 3, "hierarchyDepth": 2, "repetitionDensity": 3,
    "materialLayerCount": 3, "localDetailDensity": 3, "occlusionRisk": 2, "actionReadinessNeed": 2,
}
# detail inventory -> valid kinds + mapsTo refs to real ids
di = psa["detailInventory"]
di["details"] = [
    {"id": "chrome-trim", "zone": "body lower edge", "kind": "gloss",
     "desc": "polished chrome strip wrapping lower chassis", "mapsTo": {"ref": "chrome-base-trim"}},
    {"id": "ball-feet", "zone": "corners", "kind": "gloss",
     "desc": "4 chrome domed feet", "mapsTo": {"ref": "foot-fl"}},
    {"id": "knob-grooves-l", "zone": "carriage left", "kind": "groove",
     "desc": "concentric grip grooves", "mapsTo": {"ref": "left-knob-grip/grooves"}},
    {"id": "knob-grooves-r", "zone": "carriage right", "kind": "groove",
     "desc": "concentric grip grooves", "mapsTo": {"ref": "right-knob-grip/grooves"}},
    {"id": "platen-contour", "zone": "carriage top", "kind": "contour",
     "desc": "dark matte rubber cylinder", "mapsTo": {"ref": "platen"}},
    {"id": "bail-rod", "zone": "above platen", "kind": "contour",
     "desc": "chrome paper bail rod", "mapsTo": {"ref": "paper-bail"}},
    {"id": "return-lever", "zone": "carriage left", "kind": "contour",
     "desc": "chrome carriage return lever", "mapsTo": {"ref": "carriage-return-lever"}},
    {"id": "type-segment", "zone": "center", "kind": "contour",
     "desc": "dark type-bar segment opening", "mapsTo": {"ref": "type-basket/segment"}},
    {"id": "keycap-legends", "zone": "keyboard", "kind": "linework",
     "desc": "dark QWERTY glyphs on round caps", "mapsTo": {"ref": "keycap-field/legends"}},
    {"id": "space-bar", "zone": "front keyboard row", "kind": "contour",
     "desc": "wide low cream bar", "mapsTo": {"ref": "space-bar"}},
    {"id": "lcd-text", "zone": "panel center", "kind": "emissive",
     "desc": "backlit green LCD w/ dark segmented text", "mapsTo": {"ref": "lcd-screen/segments"}},
    {"id": "panel-labels", "zone": "panel", "kind": "linework",
     "desc": "SEND/RECEIVE/DIAL + STATUS/CONFIRM/MODE labels", "mapsTo": {"ref": "panel-buttons/labels"}},
    {"id": "royal-decal", "zone": "body top-right", "kind": "decal",
     "desc": "ROYAL / TELESCRIBE wordmark", "mapsTo": {"ref": "royal-logo-plate/wordmark"}},
    {"id": "paper-print", "zone": "top + bottom sheets", "kind": "linework",
     "desc": "grey printed fax text lines", "mapsTo": {"ref": "paper-in"}},
    {"id": "key-grime", "zone": "keyboard", "kind": "stain",
     "desc": "dirt/wear smudges on caps", "mapsTo": {"ref": "keycap-field/wear"}},
    {"id": "ribbon-split", "zone": "type basket", "kind": "contour",
     "desc": "red-over-black ribbon", "mapsTo": {"ref": "ribbon/red-black"}},
]

# ---------------------------------------------------------------- misc
spec["assumptions"] = [
    "Rear/underside geometry unseen in the single 3/4 view -> approximated as a closed rounded box.",
    "Key legends are partly AI-garbled -> plausible QWERTY layout used, not a pixel copy.",
    "Internal type-bar linkage only partly visible -> modeled as suggestive basket + ribbon.",
]
spec["risks"] = [
    "Single view: side/back proportions are inferred; report as approximate.",
    "Instanced key grid + panel buttons are hand-refined in the factory (generator emits box fallback).",
]
spec["coordinateFrame"] = {"front": "+Z", "up": "+Y",
                           "scaleReference": "chassis ~13 relative units wide"}
spec["silhouette"] = {
    "boundingShape": "wide low rounded box with a raised carriage cylinder + curling paper above",
    "aspectRatios": {"widthToHeight": 2.6, "widthToDepth": 1.4},
    "symmetry": "bilateral (left-right) about X; carriage + keyboard mirror",
    "dominantCurves": ["horizontal platen cylinder", "rounded chassis corners", "curling paper arcs"],
    "negativeSpaces": ["gap under carriage above key well", "type-basket opening", "paper curl gaps"],
    "landmarks": ["platen roller", "two round knobs", "green LCD", "4-row key grid", "chrome base line"],
}
spec["suitability"] = "conditional"

json.dump(spec, open("object-sculpt-spec.json", "w"), indent=2)
print("components:", len(spec["componentTree"]),
      "| macro:", sum(c["level"] == "macro" for c in C),
      "meso:", sum(c["level"] == "meso" for c in C),
      "micro:", sum(c["level"] == "micro" for c in C),
      "| with localFeatures:", sum(1 for c in C if c["localFeatures"]),
      "| materials:", len(spec["materials"]),
      "| repetition:", len(spec["repetitionSystems"]),
      "| views:", len(spec["qualityTargets"]["reviewViewpoints"]))
