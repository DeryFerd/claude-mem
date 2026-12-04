import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MediaCloudClient, type CloudUploadManifest } from '../../src/services/media/cloud.js';

const id = '11111111-1111-4111-8111-111111111111';
const bytes = Buffer.from('test-image');
const variant = { sha256: createHash('sha256').update(bytes).digest('hex'), width: 1, height: 1, byteLength: bytes.length, mimeType: 'image/webp' as const };
const descriptor = { id, state: 'ready', recipe: 'screenshot-v1', encoder: 'sharp-0.35.5/vips-8.17.3', viewer: variant, llm: variant };
const manifest = { id, canonical: variant } as CloudUploadManifest;

// The request URL is built by interpolating the attachment id, so a caller that
// hands in something other than a UUID could point the request at another path.
// MediaCloudReplicaResolver.resolveOnce already validates; the three public
// methods should not depend on every caller doing it first.
function countingClient(respond: (url: string) => Response) {
  let fetches = 0;
  const client = new MediaCloudClient({
    baseUrl: 'https://media.test',
    token: 'test',
    fetchImpl: (async (input: unknown) => { fetches += 1; return respond(String(input)); }) as typeof fetch,
  });
  return { client, fetches: () => fetches };
}

test('an attachment id that is not a UUID is refused before any request is sent', async () => {
  const { client, fetches } = countingClient(() => new Response(bytes));
  for (const bad of ['../escape', 'not-a-uuid', `${id}/extra`, '', '11111111-1111-3111-8111-111111111111']) {
    assert.deepEqual(await client.describe(bad), { kind: 'final', code: 'invalid_manifest' });
    assert.deepEqual(await client.readVariant(bad, 'viewer', variant), { kind: 'final', code: 'invalid_manifest' });
    assert.deepEqual(await client.deleteAttachment(bad), { kind: 'final', code: 'invalid_manifest' });
  }
  assert.equal(fetches(), 0);
});

test('a well-formed id still reaches the cloud', async () => {
  const { client, fetches } = countingClient((url) => (url.includes('/viewer') ? new Response(bytes) : Response.json(descriptor)));
  assert.equal((await client.deleteAttachment(id)).kind, 'ok');
  assert.equal((await client.describe(id)).kind, 'ok');
  assert.equal((await client.readVariant(id, 'viewer', variant)).kind, 'ok');
  assert.equal(fetches(), 3);
  assert.equal(manifest.id, id);
});
