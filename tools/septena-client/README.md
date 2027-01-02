# @septena/client

Shared zero-dependency MCP client for Septena tools (`tools/cli` and `tools/raycast`).

```js
import { createClient } from "@septena/client";

const client = createClient({ key: process.env.SEPTENA_KEY });
const { tasks } = await client.list("today");
```

Requires Node 20 or later.
