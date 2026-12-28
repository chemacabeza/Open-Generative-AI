import { KnownError } from "@/lib/server/errors";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

type Runtime = ReturnType<typeof getRuntime>;
type Body = Record<string, unknown>;

const ACTIONS: Record<string, (runtime: Runtime, body: Body) => unknown> = {
  "add-links": ({ photos }, { text }) => photos.addLinks(text),
  check: ({ photos }, { albums }) => void photos.check(albums),
  update: ({ photos }, { album, ...change }) => photos.update(album, change),
  remove: ({ photos }, { album }) => photos.remove(album),
  favorite: ({ photos }, { images, on }) => photos.mark(images, "favorite", on),
  reference: ({ photos }, { images, on }) => photos.mark(images, "reference", on),
  assign: ({ photos }, { images, album, on }) => photos.assign(images, album, on),
  delete: ({ photos }, { images }) => photos.delete(images),
  dataset: ({ photos }, body) => ({ created: photos.dataset(body) }),
  /** A picture from here, or an album's cover, as the cover of a LoRA. */
  "lora-cover": ({ photos, previews }, { image, album, lora }) => previews.setOwnCover(lora, album ? photos.coverOf(album) : photos.pathOf(image)),
  client: ({ photos }, { id, secret }) => photos.google.setClient(id, secret),
  disconnect: ({ photos }, { everything }) => (photos.cancelPick(), photos.google.disconnect(everything === true)),
  pick: async ({ photos }, { album }) => ({ picker: await photos.pick(album) }),
  "cancel-pick": ({ photos }) => photos.cancelPick(),
  cancel: ({ photos }) => photos.cancel(),
  dismiss: ({ photos }) => photos.dismiss(),
};

export const GET = () => handle(() => Response.json(getRuntime().photos.view()));

/** Every change names one action, and answers with the whole state. */
export const POST = (request: Request) =>
  handle(async () => {
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn't something the photo library can do.");
    const runtime = getRuntime();
    if (body.action !== "client" && JSON.stringify(body).length > 2e6) throw new KnownError("That is too much at once.", 413);
    const said = await act(runtime, body);
    return Response.json({ ...runtime.photos.view(), ...(typeof said === "object" && said !== null && { said }) });
  });
