import { KnownError } from "@/lib/server/errors";
import { handle, jsonError } from "@/lib/server/http";
import type { Previews } from "@/lib/server/previews/previews";
import { getRuntime } from "@/lib/server/runtime";
import { testedStrength } from "@/lib/server/women/women";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

const ACTIONS: Record<string, (previews: Previews, body: Body) => void> = {
  import: (previews, { creator }) => previews.sync(creator),
  sync: (previews) => previews.sync(),
  refresh: (previews, { models }) => previews.refresh(models),
  download: (previews, { models }) => previews.downloadAll(models),
  repair: (previews) => previews.repair(),
  cover: (previews, { model, image, lora }) => previews.setCover(model, image, lora),
  "own-cover": (previews, { lora, upload }) => {
    const file = getRuntime().uploads.find(upload);
    if (!file || file.type !== "image") throw new KnownError("Choose a PNG, JPEG or WebP picture.", 400);
    previews.setOwnCover(lora, file.path);
  },
  "restore-cover": (previews, { lora, model }) => previews.restoreCover(lora, model),
  link: (previews, { lora, model }) => previews.link(lora, model),
  find: (previews, { lora }) => previews.findOnline(lora),
  match: (previews) => previews.matchAgain(),
  auto: (previews, { on }) => previews.setAuto(on),
  cancel: (previews) => previews.cancel(),
  dismiss: (previews) => previews.dismiss(),
};

const view = () => {
  const { previews, photos, training, jobs } = getRuntime();
  const trained = training.trained();
  const tests = trained.filter(({ tested, scenes }) => tested.length + scenes.length > 0);
  return {
    ...previews.view(),
    albums: photos.byLora(),
    shelf: photos.shelf(),
    tested: Object.fromEntries(tests.map(({ sha256, tested, scenes }) => [sha256, testedStrength(tested, scenes).strength])),
    likeness: Object.fromEntries(tests.map(({ sha256, tested, scenes }) => [sha256, Math.max(...[...tested, ...scenes].map(({ likeness }) => likeness))])),
    triggers: Object.fromEntries(trained.map(({ sha256, trigger, subject }) => [sha256, `${trigger} ${subject}`])),
    used: jobs.perLora(),
  };
};

export const GET = () => handle(() => Response.json(view()));

/** Every change names one action, and answers with the whole state. */
export const POST = (request: Request) =>
  handle(async () => {
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn't something the picture library can do.");
    const { previews } = getRuntime();
    act(previews, body);
    return Response.json(view());
  });
