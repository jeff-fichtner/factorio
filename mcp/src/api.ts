import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The game's own runtime API reference (doc-html/runtime-api.json), searchable by name. */

type ApiType = string | { complex_type: string; [key: string]: unknown };

interface Parameter { name: string; description: string; type: ApiType; optional: boolean }
interface Member {
  name: string;
  description: string;
  parameters?: Parameter[];
  variant_parameter_groups?: { name: string; parameters: Parameter[] }[];
  return_values?: { type: ApiType; description: string; optional: boolean }[];
  read_type?: ApiType;
  write_type?: ApiType;
  optional?: boolean;
}
interface ApiClass { name: string; description: string; parent?: string; methods: Member[]; attributes: Member[] }
interface ApiEvent { name: string; description: string; data: Parameter[] }
interface ApiConcept { name: string; description: string; type: ApiType }
interface ApiDefine { name: string; description: string; values?: { name: string }[]; subkeys?: ApiDefine[] }
interface RuntimeApi {
  application_version: string;
  api_version: number;
  classes: ApiClass[];
  events: ApiEvent[];
  concepts: ApiConcept[];
  defines: ApiDefine[];
  global_objects: { name: string; type: string; description: string }[];
}

interface Entry { key: string; kind: string; summary: string; detail: () => string }

function typeText(t: ApiType | undefined): string {
  if (t === undefined) {
    return "nil";
  }
  if (typeof t === "string") {
    return t;
  }
  switch (t.complex_type) {
    case "array":
      return `array[${typeText(t.value as ApiType)}]`;
    case "dictionary":
    case "LuaCustomTable":
      return `${t.complex_type}[${typeText(t.key as ApiType)} → ${typeText(t.value as ApiType)}]`;
    case "union":
      return (t.options as ApiType[]).map(typeText).join(" | ");
    case "literal":
      return JSON.stringify(t.value);
    case "type":
      return typeText(t.value as ApiType);
    case "table":
    case "tuple":
      return `${t.complex_type}{ ${((t.parameters as Parameter[]) ?? []).map((p) => `${p.name}${p.optional ? "?" : ""}: ${typeText(p.type)}`).join(", ")} }`;
    default:
      return t.complex_type;
  }
}

function firstLine(text: string): string {
  return (text ?? "").split("\n")[0] ?? "";
}

function parametersText(parameters: Parameter[] | undefined): string {
  return (parameters ?? []).map((p) => `  - ${p.name}${p.optional ? " (optional)" : ""}: ${typeText(p.type)}. ${firstLine(p.description)}`).join("\n");
}

function methodDetail(owner: string, m: Member): string {
  const groups = (m.variant_parameter_groups ?? []).map((g) => `  When ${g.name}:\n${parametersText(g.parameters).replace(/^/gm, "  ")}`).join("\n");
  const returns = (m.return_values ?? []).map((r) => typeText(r.type) + (r.optional ? "?" : "")).join(", ") || "nothing";
  return [`${owner}.${m.name}(...) → ${returns}`, m.description, parametersText(m.parameters), groups].filter((s) => s !== "").join("\n");
}

function attributeDetail(owner: string, a: Member): string {
  const access = [a.read_type !== undefined ? "read" : "", a.write_type !== undefined ? "write" : ""].filter((s) => s !== "").join("/");
  return `${owner}.${a.name}: ${typeText(a.read_type ?? a.write_type)} (${access})\n${a.description}`;
}

export class ApiReference {
  readonly version: string;
  readonly #entries: Entry[] = [];
  readonly #classes = new Map<string, ApiClass>();

  constructor(install: string) {
    const api = JSON.parse(readFileSync(join(install, "doc-html", "runtime-api.json"), "utf8")) as RuntimeApi;
    this.version = `${api.application_version} (API ${api.api_version})`;
    for (const c of api.classes) {
      this.#classes.set(c.name, c);
    }
    for (const c of api.classes) {
      this.#entries.push({
        key: c.name,
        kind: "class",
        summary: firstLine(c.description),
        detail: () => this.#classDetail(c),
      });
      for (const m of c.methods) {
        this.#entries.push({ key: `${c.name}.${m.name}`, kind: "method", summary: firstLine(m.description), detail: () => methodDetail(c.name, m) });
      }
      for (const a of c.attributes) {
        this.#entries.push({ key: `${c.name}.${a.name}`, kind: "attribute", summary: firstLine(a.description), detail: () => attributeDetail(c.name, a) });
      }
    }
    for (const e of api.events) {
      this.#entries.push({ key: e.name, kind: "event", summary: firstLine(e.description), detail: () => `${e.name}\n${e.description}\nData:\n${parametersText(e.data)}` });
    }
    for (const c of api.concepts) {
      this.#entries.push({ key: c.name, kind: "concept", summary: firstLine(c.description), detail: () => `${c.name}: ${typeText(c.type)}\n${c.description}` });
    }
    const addDefine = (d: ApiDefine, prefix: string): void => {
      const key = `${prefix}${d.name}`;
      const values = (d.values ?? []).map((v) => v.name).join(", ");
      this.#entries.push({ key, kind: "define", summary: firstLine(d.description) || values.slice(0, 120), detail: () => `${key}\n${d.description}\nValues: ${values}` });
      for (const s of d.subkeys ?? []) {
        addDefine(s, `${key}.`);
      }
    };
    for (const d of api.defines) {
      addDefine(d, "defines.");
    }
    for (const g of api.global_objects) {
      this.#entries.push({ key: g.name, kind: "global", summary: `${g.type}: ${firstLine(g.description)}`, detail: () => `${g.name}: ${g.type}\n${g.description}\n\n${this.#classDetail(this.#classes.get(g.type)!)}` });
    }
  }

  /** The entry named exactly, else the best matches by name. Class members include those inherited. */
  search(query: string, limit = 20): string {
    const q = query.trim().toLowerCase();
    const exact = this.#entries.find((e) => e.key.toLowerCase() === q) ?? this.#inherited(query.trim());
    if (exact !== undefined) {
      return exact.detail();
    }
    const scored = this.#entries
      .map((e) => {
        const key = e.key.toLowerCase();
        const name = key.slice(key.lastIndexOf(".") + 1);
        const score = name === q ? 0 : name.startsWith(q) ? 1 : key.includes(q) ? 2 : e.summary.toLowerCase().includes(q) ? 3 : -1;
        return { e, score };
      })
      .filter((s) => s.score >= 0)
      .sort((a, b) => a.score - b.score || a.e.key.length - b.e.key.length);
    if (scored.length === 0) {
      return `Nothing in the ${this.version} API matches "${query}".`;
    }
    const lines = scored.slice(0, limit).map(({ e }) => `${e.kind} ${e.key}: ${e.summary}`);
    if (scored.length > limit) {
      lines.push(`… ${scored.length - limit} more; ask for a fuller name.`);
    }
    return lines.join("\n");
  }

  /** "LuaPlayer.begin_crafting" found on a parent class (LuaControl). */
  #inherited(key: string): Entry | undefined {
    const dot = key.indexOf(".");
    if (dot < 0) {
      return undefined;
    }
    let c = this.#classes.get(key.slice(0, dot));
    const member = key.slice(dot + 1);
    while (c !== undefined) {
      const m = c.methods.find((x) => x.name === member);
      if (m !== undefined) {
        return { key, kind: "method", summary: "", detail: () => methodDetail(c!.name, m) };
      }
      const a = c.attributes.find((x) => x.name === member);
      if (a !== undefined) {
        return { key, kind: "attribute", summary: "", detail: () => attributeDetail(c!.name, a) };
      }
      c = c.parent !== undefined ? this.#classes.get(c.parent) : undefined;
    }
    return undefined;
  }

  #classDetail(c: ApiClass): string {
    const lines = [`${c.name}${c.parent !== undefined ? ` (inherits ${c.parent})` : ""}`, c.description, ""];
    for (let k: ApiClass | undefined = c; k !== undefined; k = k.parent !== undefined ? this.#classes.get(k.parent) : undefined) {
      const from = k === c ? "" : ` (from ${k.name})`;
      lines.push(`Methods${from}: ${k.methods.map((m) => m.name).join(", ")}`);
      lines.push(`Attributes${from}: ${k.attributes.map((a) => a.name).join(", ")}`);
    }
    return lines.join("\n");
  }
}
