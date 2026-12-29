import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";
import type { Training } from "@/lib/server/training/training";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

const ACTIONS: Record<string, (training: Training, body: Body) => unknown> = {
  install: (training) => training.engine.install(),
  discover: (training, { creator }) => training.discover(creator),
  import: (training, { models, rights }) => training.importModels(models, rights),
  create: (training, { name, subject, rights }) => training.createLocal(name, subject, rights),
  collect: (training, { model, images, name, rights }) => {
    const chosen = getRuntime().previews.sources(model, images);
    return training.createFrom(chosen.model, chosen.images, name, rights);
  },
  prepare: (training, { datasets }) => training.prepare(datasets),
  describe: (training, { datasets }) => training.describePictures(datasets),
  update: (training, { dataset, ...change }) => training.update(dataset, change),
  approve: (training, { datasets, approved }) => training.approve(datasets, approved),
  train: (training, { datasets }) => training.train(datasets),
  pause: (training, { job }) => training.pause(job),
  resume: (training, { job }) => training.resume(job),
  cancel: (training, { job }) => training.cancel(job),
  test: (training, { job }) => training.test(job),
  dismiss: (training) => training.clearProblems(),
};

export const GET = () => handle(async () => Response.json(await getRuntime().training.view()));

/** Every change names one action, and answers with the whole state. */
export const POST = (request: Request) =>
  handle(async () => {
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn't something the training studio can do.");
    const { training } = getRuntime();
    const result = await act(training, body);
    return Response.json({ ...(await training.view()), ...(typeof result === "string" && { created: result }) });
  });
