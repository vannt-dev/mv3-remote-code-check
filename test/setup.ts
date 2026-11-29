// Preloaded into the test runner and every test process (node --import).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every scratch folder of a run goes under one folder, removed when the run ends. The test runner is
// preloaded too, so it makes the folder; the test processes it starts inherit these variables, which
// os.tmpdir() reads: TEMP and TMP on Windows, TMPDIR elsewhere.
if (!process.env.MV3RC_TEST_TMP) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3rc-test-'));
  for (const key of ['TEMP', 'TMP', 'TMPDIR', 'MV3RC_TEST_TMP']) process.env[key] = scratch;
  process.on('exit', () => {
    try {
      // Windows can keep a file locked for a moment after the process that used it has ended.
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (e) {
      console.error(`could not remove ${scratch}: ${(e as Error).message}`);
    }
  });
}
