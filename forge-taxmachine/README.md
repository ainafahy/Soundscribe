# TaxMachine — img2threejs rebuild

Procedural Three.js reconstruction of the "ROYAL · TELESCRIBE" fax‑typewriter from a
single 3/4 reference image, built with the [img2threejs](https://github.com/hoainho/img2threejs)
staged sculpt pipeline.

## What's here
- `reference/` — the reference image (`taxmachine_ref.png`, 3/4 hero) + a front view.
- `assessment.json` — pre‑spec assessment + quality contract (complex tier).
- `object-sculpt-spec.json` — the full `ObjectSculptSpec` (28 components, 6 materials,
  2 repetition systems). Passes `validate_sculpt_spec.py --strict-quality`.
- `build_spec.py` / `patch_assessment.py` — authoring scripts (provenance).
- `renders/` — pass render screenshots + reference/render comparison sheets.

## Pipeline passes (all reviewed with real renders)
`blockout → structural-pass → form-refinement → material-pass → surface-pass → lighting-pass`
are all recorded `continue` in `object-sculpt-spec.json` → `reviewHistory`.
Remaining `interaction-pass` (rigging) and `optimization-pass` are not needed for the
visual deliverable; the model exposes `root.userData.sculptRuntime` for rigging.

## The model
- Generated blockout: `../lib/taxmachine/createTaxMachineModel.generated.ts`
- Hand‑refined hero model: `../lib/taxmachine/createTaxMachineModel.ts`
- Viewer route: `../app/tax-machine/page.tsx` → visit **`/tax-machine`**
  (ACES tone mapping, RoomEnvironment reflections, studio key/fill/rim, 4 review views).

## Re‑running the scripts
Scripts need Python 3.10+. This repo has none system‑wide, so use `uv`:
```bash
uv run -p 3.12 python ~/.claude/skills/img2threejs/forge/stage2_spec/validate_sculpt_spec.py \
  object-sculpt-spec.json --strict-quality
```

## Known limitations (single‑view reconstruction)
- Rear/underside geometry is inferred (closed rounded box).
- Key legends are approximate (reference glyphs are AI‑garbled) — form over exact text.
- Internal type‑bar linkage is suggestive (basket + ribbon), not full mechanism.
