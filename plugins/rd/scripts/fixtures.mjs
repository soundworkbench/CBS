// Original fixtures. Generate boxes using an outward-oriented polygon per face.
// No imported geometry, template entities, CAD kernel or timestamps.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export function generate(kind, count) {
  const records = [];
  const emit = s => { const id = '#' + (records.length + 1); records.push(id + '=' + s + ';'); return id; };
  const app = emit("APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies')");
  const productContext = emit("PRODUCT_CONTEXT(''," + app + ",'mechanical')");
  const mm = emit("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))");
  const rad = emit("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))");
  const sr = emit("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())");
  const model = emit("(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((" + [mm,rad,sr] + "))REPRESENTATION_CONTEXT('','3D'))");

  for (let i = 0; i < count; i++) {
    const label = 'Block_' + kind + '_' + i;
    const product = emit("PRODUCT('" + label + "','" + label + "','',(" + productContext + "))");
    const form = emit("PRODUCT_DEFINITION_FORMATION('',''," + product + ")");
    const ctx = emit("PRODUCT_DEFINITION_CONTEXT('part definition'," + app + ",'design')");
    const def = emit("PRODUCT_DEFINITION('design',''," + form + "," + ctx + ")");
    const shape = emit("PRODUCT_DEFINITION_SHAPE('',''," + def + ")");
    const points = Array.from({ length: 8 }, (_, n) => {
      const xyz = [12*(i%4) + 8*(n&1), 12*Math.floor(i/4) + 8*((n>>1)&1), (i+2)*(n>>2)];
      return emit("CARTESIAN_POINT('',(" + xyz.map(v => v + '.') + "))");
    });
    const faces = [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]].map((indices, face) => {
      const loop = emit("POLY_LOOP('',(" + indices.map(n => points[n]) + "))");
      const bound = emit("FACE_OUTER_BOUND(''," + loop + ",.T.)");
      const [normal, tangent] = [['0.,0.,-1.','1.,0.,0.'],['0.,0.,1.','1.,0.,0.'],
        ['0.,-1.,0.','1.,0.,0.'],['0.,1.,0.','1.,0.,0.'],['-1.,0.,0.','0.,1.,0.'],['1.,0.,0.','0.,1.,0.']][face];
      const axis = emit("DIRECTION('',(" + normal + "))");
      const ref = emit("DIRECTION('',(" + tangent + "))");
      const placement = emit("AXIS2_PLACEMENT_3D(''," + [points[indices[0]],axis,ref] + ")");
      const plane = emit("PLANE(''," + placement + ")");
      return emit("FACE_SURFACE('',(" + bound + ")," + plane + ",.T.)");
    });
    const shell = emit("CLOSED_SHELL('',(" + faces + "))");
    const solid = emit("FACETED_BREP('" + label + "'," + shell + ")");
    const rep = emit("FACETED_BREP_SHAPE_REPRESENTATION('',(" + solid + ")," + model + ")");
    emit("SHAPE_DEFINITION_REPRESENTATION(" + shape + "," + rep + ")");
  }
  return ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('Grid of prisms'),'2;1');",
    "FILE_NAME('grid','2000-01-01T00:00:00',('Example'),('Example'),'Grid','Grid','');",
    "FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));","ENDSEC;","DATA;",...records,"ENDSEC;","END-ISO-10303-21;",""].join('\n');
}

const stepDir = new URL('../archive-assets/server/data/', import.meta.url);
if (process.argv.includes('--write')) mkdirSync(stepDir, { recursive: true });
for (const [kind, count] of Object.entries({x1:4, daq:12, a1:6})) {
  const url = new URL('sample-demo-' + kind + '.step', stepDir);
  const data = generate(kind, count);
  if (process.argv.includes('--write')) writeFileSync(url, data);
  else if (readFileSync(url, 'utf8') !== data) throw new Error('Non-reproducible STEP sample ' + kind);
}
