/** Run a command script: JSON on stdin, JSON on stdout, exit code 1 if not ok. */
export async function runCommand(handler) {
  let result;
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    result = await handler(parseInput(Buffer.concat(chunks).toString('utf8')));
  } catch (error) {
    result = { ok: false, error: error.message, ...error.details };
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.ok) process.exitCode = 1;
}

function parseInput(text) {
  let input;
  // Node's JSON errors can quote the input, which might contain a secret.
  try { input = JSON.parse(text); } catch { throw new Error('The input is not valid JSON.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('The input must be a JSON object.');
  }
  return input;
}

/** An error with extra fields to include in the JSON result. */
export function errorWith(message, details) {
  return Object.assign(new Error(message), { details });
}
