# Plugin client chunks and archive contents

Declare each optional client entry in the plugin's package.json.

```json
{
  "clientChunks": {
    "details": "src/client/details.tsx"
  },
  "archiveFiles": [
    "dist/THIRD_PARTY_NOTICES.md",
    "dist/server/data/example.json",
    "dist/server/data/reference.step"
  ]
}
```

Use `buildWorkbenchPlugin` from the workspace build script. It clears the previous distribution and builds the client entry and each declared chunk with esbuild. Place the read-only source files under `archive-assets/` using the same path after `dist/`. For example, the notices go in `archive-assets/THIRD_PARTY_NOTICES.md`. The archive includes one notices file at `dist/THIRD_PARTY_NOTICES.md` and includes data only from the declared paths under `dist/server/data/`.

Chunk IDs begin with a lowercase letter and contain at most 64 lowercase letters, digits and hyphens. Each ID produces `dist/client/chunks/<id>.js` with the named AMD ID `<package-name>/dist/client/chunks/<id>`. Keep IDs stable. The entry registers paths with the NocoBase RequireJS loader using the same-origin URL of the entry script, the host query parameters and a SHA-256 fingerprint query parameter. The package name comes from the build manifest, so the private build registers its own namespace. AMD imports resolve to host providers for React, React DOM, NocoBase and the shared workbench UI. Enable Ant Design and the router with the respective build options when used.

```ts
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader'

const details = await loadPluginChunk<typeof import('./details')>('details')
```

Use this import in the opt-in client entry. Call it when a route or an interaction needs the module. Concurrent requests share the same promise and failed requests can retry. Once the client entry has registered the paths, host-side asynchronous RequireJS also accepts the named AMD ID. Use the helper from bundled code.

To give two chunks a common dependency, pass `clientChunkAliases` to the builder. Keys are declared consumer chunk IDs. Each value maps an exact import specifier to the declared provider chunk ID. The provider must export every name the consumer imports. The builder rejects self-references and cycles. Only chunk entries can use these aliases, so the initial entry stays free of eager chunk dependencies.

| Limit | Bytes or count |
| --- | ---: |
| Business client entry and each individual chunk | 393,216 bytes each |
| All chunks for one plugin | 8,388,608 bytes and 160 chunks |
| Server entry | 6,291,456 bytes |
| Each read-only data file | 1,048,576 bytes |
| Notices and other fixed members | 262,144 bytes each |
| Entire archive, compressed and after inflation | 16,777,216 bytes each |
| Regular members | 256 |

Client sizes are the emitted minified JS bytes, including the AMD wrapper. Host providers are external and add zero bytes to these budgets. A deep link may request more than one asynchronous chunk, subject to the per-chunk and total limits. Load the chunks needed to render the first usable screen. Defer heavy optional interactions until the user activates them.

The data extensions are `.json`, `.step`, `.stp`, `.md`, `.txt` and passive `.svg`. Use plain UTF-8 data. Hidden files, test or source paths, executable extensions, and active SVG features are rejected. Archives use regular ustar members, with no links or extended headers. Total member paths including `package/` are at most 100 ASCII bytes. Declarations form an exact allowlist. Plugins without declarations retain the base nine entries, and the existing shell retains its fixed shared exports and provider budget.

After building, run `node scripts/guard-fast.mjs` to audit the entry, all chunks and build inputs. Run `node scripts/verify-all.mjs --guardrails-only --archive-report <new-json-file>` on the packed archives to verify the exact paths, lengths and SHA-256 digests for each member and archive. Run `npm run check:reproducible` to compare two clean builds and the committed archive members.

Public archives exclude WebAssembly binaries and native JavaScript under
`dist/client/assets/`. A private assembler can provide separately reviewed
host assets without changing the public archive.
