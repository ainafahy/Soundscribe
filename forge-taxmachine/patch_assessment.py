import json
d = json.load(open('assessment.json'))
psa = d['preSpecAssessment']

psa['objectClass'] = {
  "primaryType": "vintage electromechanical desktop device (manual typewriter + fax transceiver hybrid)",
  "primaryDomain": "object",
  "formLanguage": ["rounded-rectangular chassis","cylindrical platen","radial control knobs","grid of round keycaps","recessed control panel"],
  "structureKind": ["rigid molded plastic housing","chrome trim + hardware","mechanical carriage assembly","keyboard matrix","flexible paper sheets"],
  "motionPotential": ["platen knobs rotate","carriage-return lever swings","keys depress","paper feeds through platen"],
  "materialFamilies": ["cream/beige matte plastic","polished chrome/steel","dark rubber platen","printed white paper","backlit LCD glass","red/black cloth ribbon"],
  "notes": "3/4 hero view from front-left, slightly elevated, on a seamless warm-grey studio sweep with soft key light and gentle contact shadow. Logo reads ROYAL / TELESCRIBE. Front panel LCD shows 'SENDING: PAGE 1/3 TO: +1-212-555-0199'. Button clusters FAX(SEND/RECEIVE/DIAL) and (POWER/STATUS, STATUS/CONFIRM, REBIAL/MODE)."
}

psa['complexity'] = {
  "tier": "complex",
  "scores": {
    "silhouetteComplexity": 7,
    "componentCount": 8,
    "hierarchyDepth": 6,
    "repetitionDensity": 8,
    "materialLayerCount": 6,
    "localDetailDensity": 8,
    "occlusionRisk": 6,
    "actionReadinessNeed": 5
  },
  "estimatedCounts": {
    "macroComponents": 4,
    "mesoComponents": 14,
    "microFeatureGroups": 7,
    "materialLayers": 6,
    "repetitionSystems": 2
  },
  "reasoning": [
    "Grid of ~45 round keycaps is the dominant repetition system (instanced).",
    "Carriage assembly (platen, two knobs, paper bail, return lever, type basket + ribbon) is a deep sub-hierarchy.",
    "Recessed front control panel adds an LCD + two 3-button clusters (second repetition system).",
    "Six distinct materials (cream plastic, chrome, dark rubber, paper, LCD glass, ribbon).",
    "Two curling printed paper sheets (top feed + bottom output) drive silhouette beyond the box."
  ]
}

psa['specDepthDecision'].update({
  "requiredDepth":"complex","needsRepetitionSystems":True,"needsMaterialLocalOverrides":True,
  "needsMultipleReviewViews":True,"needsActionReadyHierarchy":True,
  "rationale":"Complex electromechanical object: deep carriage hierarchy, two instanced grids (keys, panel buttons), 6 materials, multiple review views (hero 3/4, front, top, left) needed."
})

psa['unknownsToResolveBeforeImplementation'] = [
  "Rear/underside geometry is unseen in a single 3/4 view — approximate as a closed rounded box.",
  "Exact key legend glyphs are partly illegible/AI-garbled — use a plausible QWERTY layout.",
  "Internal type-bar mechanism is only partly visible through the top opening — model as a suggestive basket + ribbon, not full linkage."
]

psa['detailInventory'] = {
  "scanMethod":"component-zones",
  "targetMinDetails":10,
  "note":"Each detail maps to a component.localFeatures or material.localOverrides entry in the spec.",
  "details":[
    {"id":"chrome-trim-strip","zone":"body lower edge","desc":"polished chrome strip wrapping the lower chassis edge","maps":"material:chrome + component:body-trim"},
    {"id":"ball-feet","zone":"corners underside","desc":"4 chrome spherical/domed feet","maps":"component:feet (instanced x4), material:chrome"},
    {"id":"platen-knobs","zone":"carriage left+right ends","desc":"two cream discs with concentric grip grooves","maps":"component:platen-knob x2, localFeatures:concentric-grooves"},
    {"id":"platen-roller","zone":"carriage top","desc":"dark matte rubber cylinder, paper wraps it","maps":"component:platen, material:dark-rubber"},
    {"id":"paper-bail","zone":"above platen","desc":"chrome bail bar with 2 small rubber rollers","maps":"component:paper-bail + rollers x2"},
    {"id":"carriage-return-lever","zone":"carriage left","desc":"chrome swing lever","maps":"component:return-lever, material:chrome"},
    {"id":"type-basket-ribbon","zone":"center opening","desc":"dark type-bar segment with red/black cloth ribbon","maps":"component:type-basket, material:ribbon"},
    {"id":"keycap-grid","zone":"keyboard deck","desc":"~45 round cream keycaps in 4 staggered rows with dark legends","maps":"repetitionSystem:keys (instanced), material:cream + legend override"},
    {"id":"space-bar","zone":"front keyboard row","desc":"wide low cream bar","maps":"component:space-bar"},
    {"id":"lcd-display","zone":"control panel center","desc":"greenish-grey backlit LCD, dark segmented text 'SENDING: PAGE 1/3'","maps":"component:lcd, material:lcd-glass (emissive)"},
    {"id":"fax-buttons","zone":"panel left","desc":"3 square keys SEND/RECEIVE/DIAL under 'FAX' bracket","maps":"repetitionSystem:panel-buttons"},
    {"id":"mode-buttons","zone":"panel right","desc":"3 square keys POWER/STATUS, STATUS/CONFIRM, REBIAL/MODE","maps":"repetitionSystem:panel-buttons"},
    {"id":"royal-logo","zone":"body top-right","desc":"'ROYAL / TELESCRIBE' printed logo","maps":"material:logo-decal override"},
    {"id":"paper-sheets","zone":"top feed + bottom output","desc":"two curling white sheets with grey printed fax text","maps":"component:paper-in, paper-out, material:paper"},
    {"id":"key-grime","zone":"keyboard","desc":"subtle dirt/wear smudges on some keycaps","maps":"material:cream localOverride cavity-dirt"}
  ]
}

json.dump(d, open('assessment.json','w'), indent=2)
print("patched. domain=",psa['objectClass']['primaryDomain'],"tier=",psa['complexity']['tier'],"details=",len(psa['detailInventory']['details']))
