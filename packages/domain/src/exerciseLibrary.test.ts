import {describe,expect,it} from 'vitest';
import {resolveExerciseLibraryEntry} from './exerciseLibrary';
describe('deterministic exercise library',()=>{
 it('resolves exact Hebrew and English aliases',()=>{
  expect(resolveExerciseLibraryEntry('פולי עליון')?.key).toBe('lat-pulldown');
  expect(resolveExerciseLibraryEntry('RDL')?.key).toBe('romanian-deadlift');
 });
 it('does not fuzzy-match uncertain names',()=>{
  expect(resolveExerciseLibraryEntry('פולי עליון צר אחיזה הפוכה')).toBeNull();
  expect(resolveExerciseLibraryEntry('')).toBeNull();
 });
});
