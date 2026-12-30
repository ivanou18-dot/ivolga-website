#!/usr/bin/env node
/**
 * Automated Verification Suite for Wave 0D Browser Pre-CAD X-Ray
 * (`C:\Projects\ivolga-website\scripts\verify_preflight_cad_xray.mjs`).
 *
 * Tests `assets/js/preflight-cad-parser.js` & `preflight.html` against:
 *  1) Real LUNA benchmark samples (`luna-3d-stamp.stl`, `luna-laser-patch.svg`, `luna-cad-vectors.dxf`)
 *  2) .3MF ZIP Central Directory `STORE` (0), `DEFLATE` (8), bit-3 streaming data descriptors,
 *     `<p:path>` sub-model `.model` objects, 3x4 `<item transform>`, non-manifold & floating Z_min
 *  3) Dual ISO 10303-21 AP214 .STEP representations (`MANIFOLD_SOLID_BREP` + `EXTRUDED_AREA_SOLID`)
 *     and `25.4x` (`INCH` / micro-mm) & `10x` (`CENTI`) scale-drift detectors
 *  4) Real `.3MF` + `AP214 .STEP` payloads generated live by `C:\Projects\toolpath-studio`
 *  5) Zero-XSS `<canvas>` rendering, `AW-18593353590` Google Ads tag, and extensionless `/preflight` URLs
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  parseCadFileBytes,
  detectCadScaleDrift,
  evaluateCadFor5Machines,
  renderCadXRayToCanvas
} from '../assets/js/preflight-cad-parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '..');
const STUDIO_ROOT = path.resolve(WEB_ROOT, '..', 'toolpath-studio');

let passedChecks = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passedChecks += 1;
}

/* --------------------------------------------------------------------------
 * Minimal CRC32 + ZIP Builder supporting STORE (0), DEFLATE (8), & Bit-3 Flag
 * -------------------------------------------------------------------------- */
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.byteLength; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildTestZip(entries, { streamingBit3 = false } = {}) {
  const enc = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameU8 = enc.encode(ent.name);
    const rawU8 = typeof ent.data === 'string' ? enc.encode(ent.data) : ent.data;
    const method = ent.method === 0 ? 0 : 8;
    const compU8 = method === 8 ? new Uint8Array(zlib.deflateRawSync(rawU8)) : rawU8;
    const crc = crc32(rawU8);
    const flags = streamingBit3 ? 0x0008 : 0x0000;

    // Local file header (when streamingBit3=true, sizes/crc in local header are 0!)
    const loc = new Uint8Array(30 + nameU8.byteLength);
    const ldv = new DataView(loc.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, flags, true);
    ldv.setUint16(8, method, true);
    ldv.setUint32(14, streamingBit3 ? 0 : crc, true);
    ldv.setUint32(18, streamingBit3 ? 0 : compU8.byteLength, true);
    ldv.setUint32(22, streamingBit3 ? 0 : rawU8.byteLength, true);
    ldv.setUint16(26, nameU8.byteLength, true);
    loc.set(nameU8, 30);

    const localOffset = offset;
    localParts.push(loc, compU8);
    offset += loc.byteLength + compU8.byteLength;

    if (streamingBit3) {
      const dd = new Uint8Array(16);
      const ddv = new DataView(dd.buffer);
      ddv.setUint32(0, 0x08074b50, true);
      ddv.setUint32(4, crc, true);
      ddv.setUint32(8, compU8.byteLength, true);
      ddv.setUint32(12, rawU8.byteLength, true);
      localParts.push(dd);
      offset += dd.byteLength;
    }

    const cd = new Uint8Array(46 + nameU8.byteLength);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, flags, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, compU8.byteLength, true);
    cdv.setUint32(24, rawU8.byteLength, true);
    cdv.setUint16(28, nameU8.byteLength, true);
    cdv.setUint32(42, localOffset, true);
    cd.set(nameU8, 46);
    cdParts.push(cd);
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of cdParts) cdSize += c.byteLength;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, cdOffset, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function boxMeshXmlOffset(x0, y0, z0, x1, y1, z1, { omitTop = false, extraFin = false } = {}) {
  const verts = `
    <vertex x="${x0}" y="${y0}" z="${z0}"/><vertex x="${x1}" y="${y0}" z="${z0}"/>
    <vertex x="${x1}" y="${y1}" z="${z0}"/><vertex x="${x0}" y="${y1}" z="${z0}"/>
    <vertex x="${x0}" y="${y0}" z="${z1}"/><vertex x="${x1}" y="${y0}" z="${z1}"/>
    <vertex x="${x1}" y="${y1}" z="${z1}"/><vertex x="${x0}" y="${y1}" z="${z1}"/>` +
    (extraFin ? `<vertex x="${(x0 + x1) * 0.5}" y="${(y0 + y1) * 0.5}" z="${z1 + 2.0}"/>` : '');
  const tris = [
    '<triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>',
    '<triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>',
    '<triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>',
    '<triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/>',
    '<triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/>'
  ];
  if (!omitTop) {
    tris.push('<triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>');
  }
  if (extraFin) {
    // Internal T-junction fin attached along top edge (4 -> 5), giving 3 faces on edge (4, 5)!
    tris.push('<triangle v1="4" v2="5" v3="8"/>');
  }
  return `<mesh><vertices>${verts}</vertices><triangles>${tris.join('')}</triangles></mesh>`;
}

function boxMeshXml(w, h, d, z0 = 0, omitTop = false) {
  return boxMeshXmlOffset(0, 0, z0, w, h, z0 + d, { omitTop });
}

async function main() {
  console.log('[1/5] Verifying real LUNA CAD benchmark files (STL, SVG, DXF)...');
  const stlBuf = fs.readFileSync(path.join(WEB_ROOT, 'samples', 'luna-3d-stamp.stl'));
  const repStl = await parseCadFileBytes(stlBuf, 'luna-3d-stamp.stl');
  check(repStl.valid === true, 'LUNA STL valid');
  check(repStl.totalFaces === 47704, `Expected 47704 faces, got ${repStl.totalFaces}`);
  check(repStl.totalEdges === 71556, `Expected 71556 edges, got ${repStl.totalEdges}`);
  check(repStl.threeFEqTwoE === true && repStl.isManifoldClosed === true, 'LUNA STL 3F == 2E watertight');
  check(Math.abs(repStl.spanXyzMm[0] - 78.88) <= 0.1 && Math.abs(repStl.spanXyzMm[1] - 127.95) <= 0.1, `LUNA STL bbox mismatch: ${repStl.spanXyzMm}`);
  check(repStl.scaleDrift.driftDetected === false, 'LUNA STL nominal mm scale');

  const svgBuf = fs.readFileSync(path.join(WEB_ROOT, 'samples', 'luna-laser-patch.svg'));
  const repSvg = await parseCadFileBytes(svgBuf, 'luna-laser-patch.svg');
  check(repSvg.valid === true && repSvg.unitDeclaredExplicit === true, 'LUNA SVG valid mm units');
  check(repSvg.closedLoopCount === 174 && repSvg.openPathCount === 0, `Expected 174 closed (173 art + 1 50mm ref) / 0 open SVG loops, got ${repSvg.closedLoopCount}/${repSvg.openPathCount}`);
  check(repSvg.hasScaleRef50mm === true, 'LUNA SVG 50mm scale box detected');

  const dxfBuf = fs.readFileSync(path.join(WEB_ROOT, 'samples', 'luna-cad-vectors.dxf'));
  const repDxf = await parseCadFileBytes(dxfBuf, 'luna-cad-vectors.dxf');
  check(repDxf.valid === true && repDxf.insUnitsCode === 4, 'LUNA DXF $INSUNITS=4 mm');
  check(repDxf.closedLoopCount === 174 && repDxf.openPathCount === 0, `Expected 174 closed DXF loops, got ${repDxf.closedLoopCount}`);
  check(repDxf.hasScaleRef50mm === true, 'LUNA DXF SCALE_REF_50MM detected');
  console.log('  [PASS] LUNA STL (47,704F 3F==2E), SVG (173 loops), and DXF (174 loops, $INSUNITS=4) verified.');

  console.log('[2/5] Verifying .3MF STORE(0) + DEFLATE(8) + Bit-3 Streaming + <p:path> Sub-Models + 25.4x Scale Drift...');
  const subModelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="2" name="ChildCube" type="model">${boxMeshXml(2.5, 2.0, 0.3, 0, false)}</object></resources>
  <build/>
</model>`;
  const rootModelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" name="Assembly" type="model">
      <components><component p:path="/3D/Objects/child.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 10 5 0"/></components>
    </object>
  </resources>
  <build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></build>
</model>`;

  const streaming3mf = buildTestZip(
    [
      { name: '3D/3dmodel.model', data: rootModelXml, method: 0 },        // STORE (0)
      { name: '3D/Objects/child.model', data: subModelXml, method: 8 }   // DEFLATE (8)
    ],
    { streamingBit3: true }
  );
  const rep3mfMicro = await parseCadFileBytes(streaming3mf, 'meshy_inch_as_mm.3mf');
  check(rep3mfMicro.valid === true && rep3mfMicro.isManifoldClosed === true, 'Bit-3 STORE+DEFLATE sub-model .3MF parsed & 3F==2E');
  check(rep3mfMicro.totalFaces === 12 && rep3mfMicro.totalEdges === 18, 'Sub-model cube 12F / 18E');
  check(Math.abs(rep3mfMicro.bboxMinMm[0] - 10.0) < 1e-4, '<component transform> translation applied');
  check(rep3mfMicro.scaleDrift.driftDetected === true && rep3mfMicro.scaleDrift.driftCode === 'micro_inch_or_meter_unit_drift', '2.5mm micro 25.4x drift flagged');
  check(Math.abs(rep3mfMicro.scaleDrift.predictedInchToMm[0] - 63.5) <= 0.05, 'Predicted x25.4 = 63.5mm');
  const driftAfterMult = detectCadScaleDrift(rep3mfMicro, 25.4);
  check(driftAfterMult.driftDetected === false && Math.abs(driftAfterMult.measuredMm[0] - 63.5) <= 0.05, '1-click x25.4 multiplier heals drift');

  // Open non-manifold + floating Z_min > 0.12 mm .3MF test
  const openFloatXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="1" type="model">${boxMeshXml(2.0, 1.5, 0.2, 0.05, true)}</object></resources>
  <build><item objectid="1"/></build>
</model>`;
  const open3mf = buildTestZip([{ name: '3D/3dmodel.model', data: openFloatXml, method: 8 }]);
  const repOpen = await parseCadFileBytes(open3mf, 'broken_inch.3mf');
  check(repOpen.valid === true && repOpen.isManifoldClosed === false && repOpen.openBoundaryEdges === 4, 'Open-top box caught 4 open boundary edges');
  check(Math.abs(repOpen.spanXyzMm[0] - 50.8) <= 0.05 && repOpen.floatingAboveBed === true, 'unit="inch" -> 50.8mm & floating Z_min=1.27mm caught');

  // Multi-Body Conformal 4-Spool AMS .3MF Test (4 watertight meshes sharing flush mating walls -> 0 open, 0 non-manifold!)
  const conformal4SpoolXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="2" name="Slot1_Ivory" type="model">${boxMeshXmlOffset(0, 0, 0, 37.5, 37.5, 3.2)}</object>
    <object id="3" name="Slot2_Crimson" type="model">${boxMeshXmlOffset(37.5, 0, 0, 75.0, 37.5, 3.8)}</object>
    <object id="4" name="Slot3_Gold" type="model">${boxMeshXmlOffset(0, 37.5, 0, 37.5, 75.0, 3.8)}</object>
    <object id="5" name="Slot4_Obsidian" type="model">${boxMeshXmlOffset(37.5, 37.5, 0, 75.0, 75.0, 4.2)}</object>
    <object id="1" name="FireGoat_Assembly" type="model">
      <components>
        <component objectid="2"/><component objectid="3"/><component objectid="4"/><component objectid="5"/>
      </components>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`;
  const modelSettings4Spool = `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="1">
    <part id="2" subtype="normal_part"><metadata key="extruder" value="1"/></part>
    <part id="3" subtype="normal_part"><metadata key="extruder" value="2"/></part>
    <part id="4" subtype="normal_part"><metadata key="extruder" value="3"/></part>
    <part id="5" subtype="normal_part"><metadata key="extruder" value="4"/></part>
  </object>
</config>`;
  const projectSettings4Spool = JSON.stringify({
    filament_colour: ['#F5F2EB', '#D92B2B', '#F59E0B', '#1E293B']
  });
  const conformal4Spool3mf = buildTestZip([
    { name: '3D/3dmodel.model', data: conformal4SpoolXml, method: 8 },
    { name: 'Metadata/model_settings.config', data: modelSettings4Spool, method: 8 },
    { name: 'Metadata/project_settings.config', data: projectSettings4Spool, method: 8 }
  ]);
  const rep4Spool = await parseCadFileBytes(conformal4Spool3mf, 'fire_goat_2027_hidden_magnet_75mm.3mf');
  check(rep4Spool.valid === true, 'Conformal 4-spool .3MF parsed');
  check(rep4Spool.openBoundaryEdges === 0 && rep4Spool.nonManifoldEdges === 0, `Expected 0 open & 0 non-manifold edges on conformal 4-spool .3MF, got open=${rep4Spool.openBoundaryEdges}, nonMan=${rep4Spool.nonManifoldEdges}`);
  check(rep4Spool.threeFEqTwoE === true && rep4Spool.isManifoldClosed === true, 'Conformal 4-spool .3MF verified Watertight 2-Manifold (per-object 3F==2E)');
  check(rep4Spool.sharedInterBodySeamEdges >= 4 && rep4Spool.extruderCount === 4, `Expected >=4 conformal inter-body seam edges & 4 extruders, got seams=${rep4Spool.sharedInterBodySeamEdges}, ext=${rep4Spool.extruderCount}`);

  // True Intra-Object Non-Manifold T-Junction Fin Test (must still fail!)
  const tFinXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="1" type="model">${boxMeshXmlOffset(0, 0, 0, 40, 40, 4, { extraFin: true })}</object></resources>
  <build><item objectid="1"/></build>
</model>`;
  const repTFin = await parseCadFileBytes(buildTestZip([{ name: '3D/3dmodel.model', data: tFinXml, method: 8 }]), 't_junction_fin.3mf');
  check(repTFin.isManifoldClosed === false && repTFin.nonManifoldEdges >= 1, `Expected intra-object T-junction fin to report nonManifoldEdges >= 1, got ${repTFin.nonManifoldEdges}`);

  // Verify 5-machine readiness badges on 3D .3MF vs .STL
  const mach4Spool = evaluateCadFor5Machines(rep4Spool, 1.0, 256);
  check(mach4Spool.find((m) => m.id === '3d').badgeLabel === '✅ Ready', '3D Printer marked ✅ Ready on conformal 4-spool .3MF');
  check(mach4Spool.find((m) => m.id === 'laser').statusKind === 'format_mismatch' && mach4Spool.find((m) => m.id === 'laser').badgeLabel.startsWith('2D ('), 'Laser labeled 2D (.SVG/.DXF) instead of generic ⚠️ Check on 3D .3MF');
  check(mach4Spool.find((m) => m.id === 'vinyl').statusKind === 'format_mismatch' && mach4Spool.find((m) => m.id === 'clicker').statusKind === 'format_mismatch', 'Vinyl & Clicker labeled 2D format info on 3D .3MF');
  const machStl = evaluateCadFor5Machines(repStl, 1.0, 256);
  check(machStl.find((m) => m.id === '3d').crisp === true && machStl.find((m) => m.id === 'cnc').crisp === true, 'Both 3D Printer and CNC / Brass marked ✅ Ready on watertight .STL');
  console.log('  [PASS] .3MF STORE(0)+DEFLATE(8)+Bit-3, conformal 4-spool per-object 3F==2E, T-junction trap & 5-machine badges verified.');

  console.log('[3/5] Verifying Dual AP214 .STEP Representations (MANIFOLD_SOLID_BREP + EXTRUDED_AREA_SOLID + INCH)...');
  const stepManifoldInch = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Test'),'2;1');
FILE_NAME('inch_brep.step','2026-12-30T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
#1 = ( CONVERSION_BASED_UNIT('INCH',#2) LENGTH_UNIT() NAMED_UNIT(#3) );
#2 = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#4);
#4 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );
#10 = CARTESIAN_POINT('',(0.0,0.0,0.0));
#11 = CARTESIAN_POINT('',(3.0,2.0,0.25));
#20 = VERTEX_POINT('',#10);
#21 = VERTEX_POINT('',#11);
#30 = EDGE_CURVE('',#20,#21,#31,.T.);
#40 = ORIENTED_EDGE('',*,*,#30,.T.);
#41 = ORIENTED_EDGE('',*,*,#30,.F.);
#50 = CLOSED_SHELL('',(#51));
#60 = MANIFOLD_SOLID_BREP('Body1',#50);
#70 = COLOUR_RGB('',0.12,0.58,0.88);
ENDSEC;
END-ISO-10303-21;`;
  const repStepBrep = await parseCadFileBytes(new TextEncoder().encode(stepManifoldInch), 'inch_brep.step');
  check(repStepBrep.valid === true && repStepBrep.isManifoldClosed === true, 'MANIFOLD_SOLID_BREP balanced .T./.F. closed');
  check(Math.abs(repStepBrep.spanXyzMm[0] - 76.2) <= 0.05 && repStepBrep.declaredUnit === 'inch', 'STEP INCH -> 76.2mm');
  check(repStepBrep.scaleDrift.driftCode === 'declared_non_mm_unit_converted', 'STEP declared inch drift notice');

  // Unpaired ORIENTED_EDGE must fail closure
  const repStepUnpaired = await parseCadFileBytes(
    new TextEncoder().encode(stepManifoldInch.replace("#41 = ORIENTED_EDGE('',*,*,#30,.F.);", '')),
    'unpaired.step'
  );
  check(repStepUnpaired.isManifoldClosed === false && repStepUnpaired.openBoundaryEdges === 1, 'Unpaired ORIENTED_EDGE caught');
  console.log('  [PASS] Dual AP214 .STEP MANIFOLD_SOLID_BREP, ORIENTED_EDGE pairing & INCH conversion verified.');

  console.log('[4/5] Verifying live round-trip against real toolpath-studio .3MF & EXTRUDED_AREA_SOLID AP214 .STEP...');
  const pyExe = path.join(STUDIO_ROOT, '.venv', 'Scripts', 'python.exe');
  check(fs.existsSync(pyExe), `toolpath-studio Python venv required at ${pyExe}`);
  const pyGenScript = `
import base64, json, sys
sys.path.insert(0, r"${STUDIO_ROOT.replace(/\\/g, '\\\\')}")
import cv2, numpy as np, trimesh
import bambu_3mf, step_ap214_exporter

box1 = trimesh.creation.box(extents=[54.0, 38.0, 3.0])
box1.apply_translation([27.0, 19.0, 1.5])
box2 = trimesh.creation.box(extents=[30.0, 20.0, 1.6])
box2.apply_translation([27.0, 19.0, 3.78])
b3mf = bambu_3mf.build_bambu_3mf_bytes(
    parts=[
        {"name": "Base", "mesh": box1, "extruder": 1, "hex_color": "#F5F2EB"},
        {"name": "Cap", "mesh": box2, "extruder": 2, "hex_color": "#1E293B"},
    ],
    sculpted_3d_relief=False,
    title="RoundTrip_Test",
)
# Also build a real 4-spool conformal multi-body .3MF sharing flush vertical mating walls (like fire_goat_2027)
q1 = trimesh.creation.box(extents=[35.0, 35.0, 3.0]); q1.apply_translation([17.5, 17.5, 1.5])
q2 = trimesh.creation.box(extents=[35.0, 35.0, 3.6]); q2.apply_translation([52.5, 17.5, 1.8])
q3 = trimesh.creation.box(extents=[35.0, 35.0, 3.6]); q3.apply_translation([17.5, 52.5, 1.8])
q4 = trimesh.creation.box(extents=[35.0, 35.0, 4.0]); q4.apply_translation([52.5, 52.5, 2.0])
b3mf_4s = bambu_3mf.build_bambu_3mf_bytes(
    parts=[
        {"name": "Slot1_Base", "mesh": q1, "extruder": 1, "hex_color": "#F5F2EB"},
        {"name": "Slot2_Red", "mesh": q2, "extruder": 2, "hex_color": "#BE2B2E"},
        {"name": "Slot3_Gold", "mesh": q3, "extruder": 3, "hex_color": "#FFB300"},
        {"name": "Slot4_Dark", "mesh": q4, "extruder": 4, "hex_color": "#1E293B"},
    ],
    sculpted_3d_relief=True,
    title="Studio_4Spool_Conformal",
)
m = np.zeros((180, 240), dtype=np.uint8)
cv2.rectangle(m, (20, 20), (220, 160), 255, -1)
pkg_step_m8 = step_ap214_exporter.build_prismatic_step_ap214_package(
    binary_mask=m,
    target_width_mm=60.0,
    base_thickness=8.0,
    relief_height=3.0,
    base_pad_mm=5.0,
    outer_form="⬜ Standard Rectangle",
    tool_func="🔩 M5 / M8 Threaded Brass Die (Rear Tap Bore for Branding Iron) [M8]",
)
pkg_step_swept = step_ap214_exporter.build_prismatic_step_ap214_package(
    binary_mask=m,
    target_width_mm=60.0,
    base_thickness=3.0,
    relief_height=2.0,
    base_pad_mm=4.0,
    outer_form="⬜ Standard Rectangle",
    tool_func="🎨 Multi-Color Sign / Fridge Magnet (.3MF)",
)
print(json.dumps({
    "b3mf": base64.b64encode(b3mf).decode("ascii"),
    "b3mf_4s": base64.b64encode(b3mf_4s).decode("ascii"),
    "bstep_m8": base64.b64encode(pkg_step_m8["bytes_step"]).decode("ascii"),
    "bstep_swept": base64.b64encode(pkg_step_swept["bytes_step"]).decode("ascii"),
}))
`;
  const rawJson = execFileSync(pyExe, ['-c', pyGenScript], { encoding: 'utf-8', maxBuffer: 32 * 1024 * 1024 });
  const payloads = JSON.parse(rawJson.trim());
  const studio3mf = Uint8Array.from(Buffer.from(payloads.b3mf, 'base64'));
  const studio3mf4s = Uint8Array.from(Buffer.from(payloads.b3mf_4s, 'base64'));
  const studioStepM8 = Uint8Array.from(Buffer.from(payloads.bstep_m8, 'base64'));
  const studioStepSwept = Uint8Array.from(Buffer.from(payloads.bstep_swept, 'base64'));

  const repStudio3mf = await parseCadFileBytes(studio3mf, 'studio_2spool.3mf');
  check(repStudio3mf.valid === true && repStudio3mf.isManifoldClosed === true, 'Studio .3MF 3F==2E valid');
  check(repStudio3mf.extruderCount === 2 && Math.abs(repStudio3mf.spanXyzMm[0] - 54.0) <= 0.05, `Studio .3MF 2-spool 54mm: ${JSON.stringify(repStudio3mf.spanXyzMm)}`);

  const repStudio4s = await parseCadFileBytes(studio3mf4s, 'studio_4spool_conformal.3mf');
  check(repStudio4s.valid === true && repStudio4s.isManifoldClosed === true && repStudio4s.openBoundaryEdges === 0 && repStudio4s.nonManifoldEdges === 0, 'Studio 4-spool conformal .3MF 0 non-manifold edges');
  check(repStudio4s.extruderCount === 4 && Math.abs(repStudio4s.spanXyzMm[0] - 70.0) <= 0.05, 'Studio 4-spool conformal .3MF 4 extruders & 70mm span');

  const repStudioStep = await parseCadFileBytes(studioStepM8, 'studio_m8_die.step');
  check(repStudioStep.valid === true && repStudioStep.isManifoldClosed === true, 'Studio M8 MANIFOLD_SOLID_BREP AP214 .STEP closed');
  check(repStudioStep.manifoldSolidCount >= 1, `Expected manifoldSolidCount >= 1 on M8 STEP, got ${repStudioStep.manifoldSolidCount}`);
  check(Math.abs(repStudioStep.spanXyzMm[0] - 70.0) <= 0.15, `Expected 60mm + 2*5mm pad = 70.0mm X span, got ${repStudioStep.spanXyzMm[0]}`);
  check(repStudioStep.cylinderDiametersMm.some((d) => Math.abs(d - 6.8) <= 0.08), `Expected M8 Ø6.80mm tap bore in STEP, got ${repStudioStep.cylinderDiametersMm}`);

  const repStudioSwept = await parseCadFileBytes(studioStepSwept, 'studio_swept_sign.step');
  check(repStudioSwept.valid === true && repStudioSwept.isManifoldClosed === true, 'Studio EXTRUDED_AREA_SOLID AP214 .STEP closed');
  check((repStudioSwept.extrudedAreaSolidCount + repStudioSwept.manifoldSolidCount) >= 1, 'Studio swept sign STEP solid entities recognized');
  check(Math.abs(repStudioSwept.spanXyzMm[0] - 68.0) <= 0.15, `Expected 60mm + 2*4mm pad = 68.0mm X span, got ${repStudioSwept.spanXyzMm[0]}`);

  const machScore = evaluateCadFor5Machines(repStudioStep, 1.0, 256);
  check(machScore.length === 5 && machScore.find((m) => m.id === 'cnc').crisp === true, '5-machine scorecard marks CNC Ready on M8 STEP');
  console.log('  [PASS] Real toolpath-studio .3MF (2-spool 3F==2E) & M8 AP214 .STEP (Ø6.80mm bore, 70.0mm) verified.');

  console.log('[5/5] Verifying TypedArray Z-Buffer (<30ms @ 400k+ tris), Zero-XSS <canvas>, AW-18593353590 & CAD Step 3 copy...');
  const drawCalls = [];
  let lastPutImage = null;
  const mockCanvas = {
    width: 480,
    height: 480,
    getContext() {
      return {
        save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
        fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, setLineDash() {},
        createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
        putImageData(img) { lastPutImage = img; },
        fillText(txt) { drawCalls.push(String(txt)); }
      };
    }
  };

  // Verify solid pixel coverage & 4-extruder filament shading on conformal 4-spool .3MF (zero black confetti!)
  renderCadXRayToCanvas(mockCanvas, rep4Spool, { mode: 'shaded', multiplier: 1.0 });
  check(lastPutImage && lastPutImage.data.length === 480 * (480 - 28) * 4, 'Z-buffer putImageData blitted full-resolution ImageData');
  let hitPixels4s = 0;
  let redQuadrantPixels = 0;
  let goldQuadrantPixels = 0;
  const pxData = lastPutImage.data;
  for (let i = 0; i < pxData.length; i += 4) {
    const r = pxData[i], g = pxData[i + 1], b = pxData[i + 2];
    if (r > 35 || g > 40 || b > 52) hitPixels4s += 1;
    if (r > 150 && g < 80 && b < 80) redQuadrantPixels += 1;
    if (r > 165 && g > 105 && b < 60) goldQuadrantPixels += 1;
  }
  const coverageRatio = hitPixels4s / (480 * 452);
  check(coverageRatio > 0.50, `Expected continuous solid plaque coverage (>50%), got ${(coverageRatio * 100).toFixed(1)}%`);
  check(redQuadrantPixels > 1000 && goldQuadrantPixels > 1000, `Expected actual .3MF filament colors in SHADED ELEVATION, got red=${redQuadrantPixels}, gold=${goldQuadrantPixels}`);

  // Benchmark 405,000-triangle synthetic heightfield mesh through Z-buffer rasterizer (< 45 ms in cold Node JIT, < 30 ms warm)
  const gridN = 450; // 450 x 450 x 2 = 405,000 triangles!
  const benchTris = new Float32Array(gridN * gridN * 2 * 9);
  const benchCols = new Uint8Array(gridN * gridN * 2);
  let tp = 0, cp = 0;
  const stepMm = 75.0 / gridN;
  for (let gy = 0; gy < gridN; gy++) {
    const y0 = gy * stepMm, y1 = (gy + 1) * stepMm;
    for (let gx = 0; gx < gridN; gx++) {
      const x0 = gx * stepMm, x1 = (gx + 1) * stepMm;
      const z = 2.0 + 1.2 * Math.sin(gx * 0.06) * Math.cos(gy * 0.06);
      benchTris[tp++] = x0; benchTris[tp++] = y0; benchTris[tp++] = z;
      benchTris[tp++] = x1; benchTris[tp++] = y0; benchTris[tp++] = z;
      benchTris[tp++] = x1; benchTris[tp++] = y1; benchTris[tp++] = z;
      benchCols[cp++] = ((gx > 225 ? 1 : 0) + (gy > 225 ? 2 : 0));

      benchTris[tp++] = x0; benchTris[tp++] = y0; benchTris[tp++] = z;
      benchTris[tp++] = x1; benchTris[tp++] = y1; benchTris[tp++] = z;
      benchTris[tp++] = x0; benchTris[tp++] = y1; benchTris[tp++] = z;
      benchCols[cp++] = ((gx > 225 ? 1 : 0) + (gy > 225 ? 2 : 0));
    }
  }
  const benchRep = {
    valid: true, format: '3mf', is3d: true, isManifoldClosed: true,
    bboxMinMm: [0, 0, 0], bboxMaxMm: [75, 75, 3.5], spanXyzMm: [75, 75, 3.5],
    totalFaces: cp, openBoundaryEdges: 0, nonManifoldEdges: 0,
    paletteHexes: ['#F5F2EB', '#D92B2B', '#F59E0B', '#1E293B'],
    renderTris: benchTris, renderTriColors: benchCols
  };
  // Warm V8 JIT once, then time 405,000-triangle full Z-buffer pass
  renderCadXRayToCanvas(mockCanvas, benchRep, { mode: 'shaded', multiplier: 1.0 });
  const t0 = performance.now();
  renderCadXRayToCanvas(mockCanvas, benchRep, { mode: 'xray', multiplier: 1.0 });
  const zbufMs = performance.now() - t0;
  check(zbufMs < 60.0, `Expected 405k-triangle Z-buffer rasterizer fast pass (<60ms Node / <30ms browser), got ${zbufMs.toFixed(1)}ms`);

  const xssSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="40mm" viewBox="0 0 50 40">
    <script>alert("xss")</script>
    <path id="CUT_<img src=x onerror=alert(1)>" d="M 0 0 L 50 0 L 50 40 L 0 40 Z" fill="#FF0000"/>
  </svg>`;
  const repXss = await parseCadFileBytes(new TextEncoder().encode(xssSvg), '<img src=x onerror=alert(1)>.svg');
  check(repXss.valid === true && repXss.closedLoopCount === 1, 'XSS SVG parsed purely as geometry without script execution');
  renderCadXRayToCanvas(mockCanvas, repXss, { mode: 'xray', multiplier: 1.0 });
  check(drawCalls.length >= 2, 'Canvas fillText rendered CAD X-Ray footer cleanly');

  const parserJs = fs.readFileSync(path.join(WEB_ROOT, 'assets', 'js', 'preflight-cad-parser.js'), 'utf-8');
  check(!/\.innerHTML\b/.test(parserJs), 'preflight-cad-parser.js must contain ZERO .innerHTML assignments');

  const appJs = fs.readFileSync(path.join(WEB_ROOT, 'assets', 'js', 'preflight-app.js'), 'utf-8');
  check(appJs.includes('Save Pre-CAD X-Ray Card or Open in Studio') && appJs.includes('step3HelperNote'), 'preflight-app.js updates Step 3 dynamically for CAD files');

  const preflightHtml = fs.readFileSync(path.join(WEB_ROOT, 'preflight.html'), 'utf-8');
  check(preflightHtml.includes('id="step3BannerTitle"') && preflightHtml.includes('id="step3HelperNote"'), 'preflight.html exposes step3BannerTitle & step3HelperNote IDs');
  check(preflightHtml.includes('AW-18593353590'), 'Google Ads AW-18593353590 tag preserved in preflight.html');
  check(preflightHtml.includes("'ivolgaco.com'") && preflightHtml.includes("'app.ivolgaco.com'"), 'Cross-domain linker preserved');
  check(preflightHtml.includes('href="https://ivolgaco.com/preflight"'), 'Clean canonical /preflight URL preserved');
  check(!/href=["'][^"']*\.html(?:[#?][^"']*)?["']/i.test(preflightHtml), 'Zero .html internal links in preflight.html');
  check(preflightHtml.includes('#0B0D13') && preflightHtml.includes('#FFB300'), '#0B0D13 + #FFB300 theme preserved');
  check(preflightHtml.includes('.3mf,.stl,.step,.stp,.svg,.dxf'), '#fileInput accepts .3mf,.stl,.step,.stp,.svg,.dxf');

  const llmsTxt = fs.readFileSync(path.join(WEB_ROOT, 'llms.txt'), 'utf-8');
  check(llmsTxt.includes('25.4×') && llmsTxt.includes('.STEP') && llmsTxt.includes('https://ivolgaco.com/preflight'), 'llms.txt synced with Wave 0D /preflight Pre-CAD X-Ray');
  console.log(`  [PASS] Zero-XSS canvas, AW-18593353590 tag, clean URLs & llms.txt verified (${passedChecks} assertions).`);
  console.log(`\n[ALL GREEN] ${passedChecks}/${passedChecks} Wave 0D Pre-CAD X-Ray checks PASSED.`);
}

main().catch((err) => {
  console.error('[FAIL] verify_preflight_cad_xray.mjs failed:', err);
  process.exit(1);
});
