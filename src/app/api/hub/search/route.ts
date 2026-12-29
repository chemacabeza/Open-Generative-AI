import type { NextRequest } from "next/server";
import { withHub } from "@/lib/server/local/routes";

export const GET = ({ nextUrl: { searchParams } }: NextRequest) =>
  withHub(({ hub }) => hub.search({ query: searchParams.get("q") ?? "", family: searchParams.get("family"), sort: searchParams.get("sort"), cursor: searchParams.get("cursor") }));
