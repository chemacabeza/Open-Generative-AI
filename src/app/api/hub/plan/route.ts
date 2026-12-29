import type { NextRequest } from "next/server";
import { withHub } from "@/lib/server/local/routes";

/** What downloading a file would do. Starts nothing. */
export const GET = ({ nextUrl: { searchParams } }: NextRequest) => withHub((local) => local.plan(searchParams.get("id") ?? "", searchParams.get("file") ?? ""));
