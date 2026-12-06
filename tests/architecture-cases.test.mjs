import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHITECTURE_CASES, CASE_DEMO_STRATEGIES, CASE_SOURCES_CHECKED_AT,
  getArchitectureCase, searchArchitectureCases,
} from '../dist/core/architecture-cases.js';
import {getBuildingType} from '../dist/core/building-types.js';
import {createMassingStudy, createBuildingFromStudy, massingMesh, MASSING_PARAMETER_LIMITS} from '../dist/core/architecture-massing.js';
import {analyzeBuildingProject} from '../dist/core/building-project.js';

test('curated catalog covers six regions, fourteen functional families and all twelve strategies', () => {
  assert.equal(ARCHITECTURE_CASES.length, 24);
  assert.equal(new Set(ARCHITECTURE_CASES.map(c => c.id)).size, 24);
  assert.equal(new Set(ARCHITECTURE_CASES.map(c => c.familyId)).size, 14);
  assert.deepEqual(new Set(ARCHITECTURE_CASES.map(c => c.region)), new Set(['亚洲', '欧洲', '非洲', '北美洲', '南美洲', '大洋洲']));
  assert.deepEqual(new Set(ARCHITECTURE_CASES.map(c => c.demo.strategy)), new Set(CASE_DEMO_STRATEGIES));
  assert.ok(Math.min(...ARCHITECTURE_CASES.map(c => c.year)) < 200);
  for (const c of ARCHITECTURE_CASES) assert.equal(getBuildingType(c.typeId).familyId, c.familyId, c.id);
});

test('every historical fact and metadata field binds to dated direct sources', () => {
  const allSourceIds = new Set();
  const primaryKinds = new Set(['operator', 'architect', 'architect-foundation', 'heritage-authority', 'museum']);
  for (const c of ARCHITECTURE_CASES) {
    assert.ok(c.sources.length >= 1 && c.sources.length <= 2, c.id);
    const ids = new Set(c.sources.map(s => s.id));
    assert.equal(ids.size, c.sources.length);
    for (const s of c.sources) {
      assert.ok(!allSourceIds.has(s.id), `ambiguous source id: ${s.id}`);
      allSourceIds.add(s.id);
      const url = new URL(s.url);
      assert.equal(url.protocol, 'https:');
      assert.equal(url.username + url.password, '');
      assert.ok(primaryKinds.has(s.kind));
      assert.equal(s.checkedAt, CASE_SOURCES_CHECKED_AT);
      assert.match(s.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(s.evidence.length > 10);
      assert.match(s.scope, /不为 demo 尺寸提供依据/);
    }
    const bound = [...Object.values(c.fieldSources), ...c.facts.map(f => f.sourceIds)];
    assert.ok(c.facts.length >= 2);
    for (const field of ['name', 'location', 'architect', 'completed']) {
      assert.ok(c[field].length > 0);
      assert.ok(c.fieldSources[field].length > 0);
    }
    for (const refs of bound) {
      assert.ok(Array.isArray(refs) && refs.length > 0);
      for (const id of refs) assert.ok(ids.has(id), `${c.id} references an absent source ${id}`);
    }
  }
});

test('case search combines Chinese, normalized Latin names and independent filters', () => {
  assert.deepEqual(searchArchitectureCases('萨伏伊').map(c => c.id), ['villa-savoye']);
  assert.deepEqual(searchArchitectureCases('POMPEIA').map(c => c.id), ['sesc-pompeia']);
  assert.deepEqual(searchArchitectureCases('unite marseille').map(c => c.id), ['unite-marseille']);
  assert.deepEqual(searchArchitectureCases('snohetta').map(c => c.id), ['bibliotheca-alexandrina']);
  assert.deepEqual(searchArchitectureCases('ＳＡＶＯＹＥ').map(c => c.id), ['villa-savoye']);
  assert.deepEqual(searchArchitectureCases('图书馆', {region: '亚洲'}).map(c => c.id), ['sendai-mediatheque']);
  assert.deepEqual(searchArchitectureCases('', {familyId: 'housing', region: '非洲'}).map(c => c.id), ['new-gourna']);
  assert.deepEqual(searchArchitectureCases('', {typeId: 'sport.stadium'}).map(c => c.id), ['beijing-national-stadium']);
  assert.deepEqual(searchArchitectureCases('no-such-reference'), []);
  assert.equal(getArchitectureCase('missing'), null);
  assert.equal(getArchitectureCase(null), null);
  const results = searchArchitectureCases('');
  results.pop();
  assert.equal(ARCHITECTURE_CASES.length, 24);
});

test('historical stages and uncertain attribution are not flattened to false precision', () => {
  assert.match(getArchitectureCase('fallingwater').completed, /1936–1938.*1939/);
  assert.match(getArchitectureCase('sesc-pompeia').completed, /1982.*1986/);
  assert.match(getArchitectureCase('sendai-mediatheque').completed, /2000.*竣工.*2001.*开馆/);
  assert.match(getArchitectureCase('marina-bay-sands').completed, /2010.*2011/);
  assert.match(getArchitectureCase('pantheon-rome').architect, /未具名/);
  assert.match(getArchitectureCase('pantheon-rome').completed, /118–125.*609/);
  assert.match(getArchitectureCase('new-gourna').completed, /阶段/);
  assert.match(getArchitectureCase('sydney-opera-house').architect, /Utzon.*Hall/);
});

test('editing studies cannot rewrite the cited catalog or turn teaching dimensions into measured data', () => {
  for (const c of ARCHITECTURE_CASES) {
    assert.equal(c.demo.kind, 'original-parametric-study');
    assert.equal(c.demo.parameterSource, 'platform-teaching-assumptions');
    assert.equal(c.demo.isOriginalBuildingModel, false);
    assert.equal(c.demo.sourceDimensionsUsed, false);
    assert.equal(c.demo.engineeringApproved, false);
    assert.match(c.demo.label, /非原建筑 BIM/);
    assert.match(c.demo.assumptions.join(' '), /未使用原建筑 CAD 或测绘尺寸/);
    assert.equal(c.lessons.length, 3);
    assert.equal(c.designPrompts.length, 3);
    assert.ok(Object.isFrozen(c.demo.parameters));
    assert.ok(Object.isFrozen(c.facts[0].sourceIds));
    assert.throws(() => {c.demo.parameters.width = 999;}, TypeError);
    const study = createMassingStudy(c);
    assert.equal(study.caseId, c.id);
    assert.equal(study.typeId, c.typeId);
    assert.equal(study.provenance.isOriginalBuildingModel, false);
    assert.deepEqual(study.provenance.sourceUrls, c.sources.map(s => s.url));
    assert.deepEqual(study.parameters, c.demo.parameters);
    study.parameters.width += 1;
    assert.notEqual(study.parameters.width, c.demo.parameters.width);
  }
});

test('every catalog demo yields valid bounded geometry with its own assumptions preserved', () => {
  for (const c of ARCHITECTURE_CASES) {
    for (const [key, [min, max]] of Object.entries(MASSING_PARAMETER_LIMITS)) {
      const value = c.demo.parameters[key];
      assert.equal(typeof value, 'number');
      assert.ok(Number.isFinite(value) && value >= min && value <= max, `${c.id}: ${key}`);
    }
    assert.ok(Number.isInteger(c.demo.parameters.levels));
    const study = createMassingStudy(c);
    assert.ok(c.demo.assumptions.every(note => study.provenance.assumptions.includes(note)));
    const mesh = massingMesh(study);
    assert.ok(mesh.vertices.length > 0 && mesh.faces.length > 0);
    assert.ok(mesh.vertices.every(point => point.every(Number.isFinite)));
    assert.ok(mesh.bounds.width > 0 && mesh.bounds.depth > 0 && mesh.bounds.height > 0);
    assert.equal(mesh.isOriginalBuildingModel, false);
    assert.equal(mesh.engineeringApproved, false);
  }
});

test('all reference defaults can continue into typed rectangular drafts without a reconstruction claim', () => {
  for (const c of ARCHITECTURE_CASES) {
    const project = createBuildingFromStudy(createMassingStudy(c));
    assert.equal(project.designProfile.sourceCaseId, c.id);
    assert.equal(project.designProfile.typeId, c.typeId);
    assert.equal(project.levels.length, c.demo.parameters.levels);
    assert.equal(project.provenance.kind, 'massing-envelope-translation');
    assert.match(project.provenance.note, /未保留曲面/);
    assert.match(project.provenance.note, /不是原建筑BIM/);
    assert.ok(project.spaces.length > 0);
    const failures = analyzeBuildingProject(project).checks.filter(check => check.source === 'geometry' && check.status === 'fail');
    assert.deepEqual(failures, [], c.id);
  }
});
