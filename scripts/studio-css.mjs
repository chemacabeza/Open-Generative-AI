/*
 * Builds the styles of the cloud studios. They were written for Tailwind 3 and for a page of their own, so
 * every rule is kept inside the studio's own frame, and their colors become the ones of this app.
 * Run it after changing something in src/cloud-studios: npm run studio-css. A unit test notices when it wasn't.
 */
import { transform } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwind from "tailwindcss3";

const root = path.resolve(import.meta.dirname, "..");
const from = path.join(root, "src/cloud-studios");
const FONT = ["Instrument Sans Variable", "system-ui", "sans-serif"];

const FRAMES = {
  studio: {
    css: ["studio/tailwind.css", "studio/app.css"],
    theme: {
      width: { 18: "4.5rem" }, height: { 18: "4.5rem", 22: "5.5rem" },
      colors: { "app-bg": "#050505", "panel-bg": "#0a0a0a", "card-bg": "#111111", primary: { DEFAULT: "#22d3ee", hover: "#06b6d4" }, secondary: "#a1a1aa", muted: "#52525b" },
    },
  },
  "workflow-builder": { css: ["workflow-builder/tailwind.css"], theme: {} },
  agents: { css: ["agents/tailwind.css"], theme: { colors: { primary: "#3898ec", "primary-bg": "#121212", "secondary-bg": "#1E1E1E", "primary-text": "#E0E0E0", "secondary-text": "#B0B0B0", divider: "#333333" } } },
  "design-agent": {
    css: ["design-agent/tailwind.css"],
    theme: {
      colors: { primary: "var(--primary)", divider: "var(--border-subtle)", "bg-page": "var(--bg-page)", "bg-card": "var(--bg-card)", "bg-card-hover": "var(--bg-card-hover)", "primary-text": "var(--text-primary)", "secondary-text": "var(--text-secondary)", "border-main": "var(--border-default)" },
      animation: { "pulse-slow": "pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite" },
    },
  },
};

/** Their colors, and what this app uses for the same thing. */
const COLORS = {
  "#22d3ee": "#93a9f6", "#06b6d4": "#b6c5fb", "#3898ec": "#93a9f6", "#3b82f6": "#93a9f6",
  "#030303": "#12141c", "#050505": "#12141c", "#0a0a0a": "#171a24", "#0a0a0b": "#171a24", "#111111": "#1b1e29", "#121212": "#12141c", "#121215": "#1b1e29", "#141414": "#1b1e29", "#1e1e1e": "#1b1e29",
  "#84cc16": "#93a9f6", "#a3e635": "#b6c5fb", "#e2f924": "#93a9f6", "#d4ed1b": "#b6c5fb", "#d8ff00": "#93a9f6",
  "#f6f7f9": "#faf5ea",
};
const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const recolor = (value) => {
  let next = value;
  for (const [was, is] of Object.entries(COLORS)) {
    const [r, g, b] = channels(was);
    next = next.replace(new RegExp(was, "gi"), is)
      .replace(new RegExp(`rgb\\(${r} ${g} ${b}(?=[ /)])`, "g"), `rgb(${channels(is).join(" ")}`)
      .replace(new RegExp(`rgba\\(${r}, ?${g}, ?${b},`, "g"), `rgba(${channels(is).join(", ")},`);
  }
  return next;
};

/** `.a, body .b` becomes `.frame .a, .frame .b`. Conditions on the page's theme stay in front. */
const within = (frame) => ({
  postcssPlugin: "within-frame",
  OnceExit(sheet) {
    sheet.walkAtRules(/^(theme|import|charset)$/, (rule) => void rule.remove());
    sheet.walkDecls((decl) => void (decl.value = recolor(decl.value)));
    sheet.walkRules((rule) => {
      if (rule.parent.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
      rule.selectors = [...new Set(rule.selectors.map((selector) => {
        const [, theme = "", rest] = /^((?::root)?\[data-theme="?\w+"?\])?\s*(.*)$/s.exec(selector);
        const own = rest.replace(/^(html|body|:root|:host)(?=$|[\s.:[>])\s*/, "");
        return `${theme ? `${theme} ` : ""}${frame}${own ? ` ${own}` : ""}`;
      }))];
    });
  },
});

export async function studioCss(name) {
  const { css, theme } = FRAMES[name];
  const config = { darkMode: "class", content: [path.join(from, name, "**/*.{js,jsx}")], theme: { extend: { fontFamily: { sans: FONT }, ...theme } } };
  // The second file repeats Tailwind's own parts.
  const source = css.map((file, at) => readFileSync(path.join(from, file), "utf8").replace(at > 0 ? /@tailwind \w+;/g : /$^/, "").replaceAll("'Inter'", "'Instrument Sans Variable'")).join("\n");
  const { css: built } = await postcss([tailwind(config), within(`.studio-${name}`)]).process(source, { from: path.join(from, css[0]) });
  return (await transform(built, { loader: "css", minify: true, target: "chrome120" })).code;
}

export const FRAME_NAMES = Object.keys(FRAMES);
export const fileOf = (name) => path.join(from, name, "styles.css");

if (process.argv[1] === import.meta.filename) {
  for (const name of FRAME_NAMES) {
    const css = await studioCss(name);
    writeFileSync(fileOf(name), css);
    console.log(`${path.relative(root, fileOf(name))}: ${Math.round(css.length / 1000)} kB`);
  }
}
