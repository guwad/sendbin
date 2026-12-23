import { preparePreviews } from "../app/api/library/storage.ts";
import { withUser } from "../app/space.ts";

async function run() {
  if (!process.env.HOST_DATABASE_URL) return preparePreviews();
  const { database } = await import("../db/runtime.ts");
  const { user } = await import("../db/schema.ts");
  const total = { generated: 0, cached: 0, failed: 0 };
  for (const { id } of await database().select({ id: user.id }).from(user)) {
    const counts = await withUser(id, preparePreviews);
    total.generated += counts.generated;
    total.cached += counts.cached;
    total.failed += counts.failed;
  }
  return total;
}

if (!process.env.HOST_DATABASE_URL && process.env.HOST_LOCAL_DEMO !== "1") {
  throw Error(
    "Configure private storage or explicitly select HOST_LOCAL_DEMO=1.",
  );
}

run()
  .then((counts) => {
    console.log(JSON.stringify(counts));
    if (counts.failed) process.exitCode = 1;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
