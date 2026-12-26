import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupKeyFor,
  normalizeTitleBase,
  parseTitle,
  sourceScore,
  titlesMatch,
} from '../src/music/dedupe.ts';
import { parseCsv, parseNameCell, parseSheet, detectColumns } from '../src/services/tracker.ts';

test('parseTitle strips trackers emoji and extracts version labels', () => {
  assert.deepEqual(parseTitle('⭐ At The Gate [V4]'), {
    title: 'At The Gate',
    versionLabel: 'V4',
    disambiguators: [],
    altHints: [],
  });
  const dotted = parseTitle('Some Song [V1.5]');
  assert.equal(dotted.title, 'Some Song');
  assert.equal(dotted.versionLabel, 'V1.5');
});

test('parseTitle keeps disambiguators that mean different files', () => {
  const cake1 = parseTitle('Cake [Song 1]');
  const cake2 = parseTitle('Cake [Song 2]');
  assert.equal(cake1.versionLabel, null);
  assert.deepEqual(cake1.disambiguators, ['Song 1']);
  assert.notEqual(
    groupKeyFor('self-titled', cake1.title, cake1.disambiguators),
    groupKeyFor('self-titled', cake2.title, cake2.disambiguators),
  );
});

test('titlesMatch collapses spelling / leet variants but not different recordings', () => {
  assert.ok(titlesMatch(normalizeTitleBase('Living Reckless'), normalizeTitleBase('Living Reckle$$')));
  assert.ok(titlesMatch(normalizeTitleBase('High School'), normalizeTitleBase('Highschool')));
  assert.equal(titlesMatch(normalizeTitleBase('Drip'), normalizeTitleBase('Dogg')), false);
  // Similar-looking but genuinely different titles must stay separate.
  assert.equal(titlesMatch(normalizeTitleBase('Killa'), normalizeTitleBase('Killer')), false);
  assert.equal(titlesMatch(normalizeTitleBase('Cake'), normalizeTitleBase('Cake')), true);
});

test('sourceScore prefers complete, high-quality sources over snippets', () => {
  const full = sourceScore({ quality: 'Lossless', availability: 'Full', songType: 'Album Track', lengthSeconds: 180 });
  const snippet = sourceScore({ quality: 'High Quality', availability: 'Snippet', songType: 'Throwaway', lengthSeconds: 20 });
  const demo = sourceScore({ quality: 'CD Quality', availability: 'Full', songType: 'Demo', lengthSeconds: 180 });
  assert.ok(full > demo, 'full lossless beats demo');
  assert.ok(demo > snippet, 'demo beats snippet');
  const unavailable = sourceScore({ quality: 'Lossless', availability: 'Not Available', songType: 'OG File' });
  assert.ok(unavailable < snippet, 'unavailable sources rank last');
});

test('groupKeyFor scopes groups per era', () => {
  assert.equal(groupKeyFor('die-lit', 'Dog Food', []), 'die-lit:dogfood');
  assert.notEqual(groupKeyFor('die-lit', 'Dog Food', []), groupKeyFor('self-titled', 'Dog Food', []));
});

test('parseCsv handles quotes, commas and newlines inside cells', () => {
  const csv = 'Era,Name,Notes\nDie Lit,"Dog Food [V1]","leaked, ""finally""\nsecond line"\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'Dog Food [V1]');
  assert.equal(rows[1][2], 'leaked, "finally"\nsecond line');
});

test('parseNameCell splits title, producers, features and alt titles', () => {
  const parsed = parseNameCell(
    "⭐ At The Gate [V4]<br>(prod. Pi'erre Bourne)<br>(Buzz 'Em In, Let 'Em In)",
  );
  assert.equal(parsed.title, "⭐ At The Gate [V4]");
  assert.equal(parsed.producers, "Pi'erre Bourne");
  assert.equal(parsed.alts, "Buzz 'Em In; Let 'Em In");
  const feat = parseNameCell('satan<br>(with Playboi Carti) (prod. ???)');
  assert.equal(feat.producers, '???');
  assert.equal(feat.features, 'Playboi Carti');
  const multi = parseNameCell('TRIM [TOUR INTRO]<br>(with Future) (prod. TM88, Akachi)');
  assert.equal(multi.producers, 'TM88, Akachi');
  assert.equal(multi.features, 'Future');
});

const TRACKER_CSV = `Era,Name,Notes,Track Length,Leak Date,File Date,Type,Available Length,Quality,Link(s)
4 Total Full / 0 OG File / 2 Unavailable,,Unavailable,,,,"",,, 
Die Lit,"Dog Food [V1]","OG Filename: Carti Pierre1 RUFF",3:06,Apr 29 2023,2017,Demo,Full,CD Quality,https://pillows.su/f/aaa
Die Lit,"⭐ Dog Food [V3]","release ready",2:14,Oct 14 2018,May 2 2018,Throwaway,Full,High Quality,https://pillows.su/f/bbb
,,,,,,,,,
`;
test('parseSheet detects the tracker layout and extracts records', () => {
  const rows = parseCsv(TRACKER_CSV);
  const cols = detectColumns(rows[0]);
  assert.ok(cols, 'header detected');
  const parsed = parseSheet(TRACKER_CSV, 'tracker-test');
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].era, 'Die Lit');
  assert.equal(parsed.records[0].url, 'https://pillows.su/f/aaa');
  assert.equal(parsed.records[1].quality, 'High Quality');
  assert.equal(parsed.records[1].length, '2:14');
});
