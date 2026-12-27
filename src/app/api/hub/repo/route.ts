import type { NextRequest } from "next/server";
import { withHub } from "@/lib/server/local/routes";

export const GET = ({ nextUrl }: NextRequest) => withHub(({ hub }) => hub.open(nextUrl.searchParams.get("id") ?? ""));
