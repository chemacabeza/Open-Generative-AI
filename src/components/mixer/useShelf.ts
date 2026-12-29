import { useCallback, useEffect, useState } from "react";

interface Row {
  id: string;
  name: string;
  value: { text?: string };
}
const PLACE = "mixer-place", FAVORITE = "mixer-favorite";
const send = async (kind: string, method = "GET", body?: object): Promise<Row[] | string> => {
  const response = await fetch(`/api/presets?kind=${kind}`, { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as (Row[] & { error?: string }) | null | undefined;
  return response?.ok && answer ? answer : (answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
};

/** Favorites of the galleries and the user's own places. They are in the studio's database, so they outlast the browser and the container. */
export function useShelf(onProblem: (problem: string) => void) {
  const [places, setPlaces] = useState<Row[]>([]);
  const [marks, setMarks] = useState<Row[]>([]);
  useEffect(() => {
    void send(PLACE).then((rows) => typeof rows !== "string" && setPlaces(rows));
    void send(FAVORITE).then((rows) => typeof rows !== "string" && setMarks(rows));
  }, []);
  const take = useCallback((rows: Row[] | string, set: (rows: Row[]) => void) => {
    if (typeof rows === "string") onProblem(rows);
    else set(rows);
    return typeof rows !== "string";
  }, [onProblem]);
  return {
    places: places.flatMap(({ id, name, value }) => (value.text ? [{ id, name, text: value.text }] : [])),
    favorites: new Set(marks.map(({ name }) => name)),
    favor: async (name: string) => {
      const mark = marks.find((each) => each.name === name);
      return take(mark ? await send(FAVORITE, "DELETE", { id: mark.id }) : await send(FAVORITE, "POST", { name, value: {} }), setMarks);
    },
    addPlace: async (name: string, text: string) => take(await send(PLACE, "POST", { name, value: { text } }), setPlaces),
    removePlace: async (id: string) => take(await send(PLACE, "DELETE", { id }), setPlaces),
  };
}
export type MixerShelf = ReturnType<typeof useShelf>;
