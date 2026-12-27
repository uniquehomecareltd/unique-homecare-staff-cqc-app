type Node = Record<string, any>;

// Match naming tokens, not substrings ("candidate", "update", "format").
function temporalFormat(name: string): "date" | "date-time" | undefined {
  const tokens = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/);
  const last = tokens.at(-1);
  if (tokens.includes("timestamp") || tokens.includes("datetime") ||
      last === "at" || last === "time") return "date-time";
  if (tokens.includes("date")) return "date";
}

/** Walk request bodies only, including shared, nested and composed schemas. */
export function findMissingTemporalFormats(contract: Node): string[] {
  const failures = new Set<string>();
  const resolve = (ref: string): Node => {
    if (!ref.startsWith("#/")) throw new Error(`Unsupported contract reference: ${ref}`);
    const value = ref.slice(2).split("/").reduce(
      (node, key) => node?.[key.replace(/~1/g, "/").replace(/~0/g, "~")],
      contract,
    );
    if (!value) throw new Error(`Unresolved contract reference: ${ref}`);
    return value;
  };
  const inspect = (schema: Node, location: string, expected?: string, seen = new Set<Node>()) => {
    if (!schema || seen.has(schema)) return;
    const nextSeen = new Set(seen).add(schema);
    if (schema.$ref) {
      // Retain the property location for diagnostics when its type is shared.
      inspect(resolve(schema.$ref), expected ? location : schema.$ref.split("/").at(-1)!,
        expected, nextSeen);
    }
    const exception = schema["x-temporal-format-exception"];
    if (exception !== undefined && (typeof exception !== "string" || !exception.trim())) {
      failures.add(`${location}: x-temporal-format-exception must contain a written reason`);
    }
    const isString = schema.type === "string" ||
      (Array.isArray(schema.type) && schema.type.includes("string"));
    if (expected && (isString || (!schema.type && !schema.$ref &&
        !schema.allOf && !schema.anyOf && !schema.oneOf)) &&
        !(typeof exception === "string" && exception.trim()) &&
        schema.format !== expected) {
      failures.add(`${location}: expected explicit format: ${expected} (found ${schema.format ?? "none"}); non-temporal fields require x-temporal-format-exception with a written reason`);
    }
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      inspect(property as Node, `${location}.${name}`, temporalFormat(name), nextSeen);
    }
    if (schema.items) inspect(schema.items, `${location}[]`, expected, nextSeen);
    for (const keyword of ["allOf", "anyOf", "oneOf"]) {
      for (const [index, branch] of (schema[keyword] ?? []).entries()) {
        inspect(branch, `${location}.${keyword}[${index}]`, expected, nextSeen);
      }
    }
    if (typeof schema.additionalProperties === "object") {
      inspect(schema.additionalProperties, `${location}.*`, undefined, nextSeen);
    }
  };
  for (const [path, item] of Object.entries(contract.paths ?? {})) {
    for (const method of ["get", "put", "post", "delete", "patch", "options", "head", "trace"]) {
      let body = (item as Node)[method]?.requestBody;
      if (!body) continue;
      if (body.$ref) body = resolve(body.$ref);
      for (const media of Object.values(body.content ?? {})) {
        inspect((media as Node).schema, `${method.toUpperCase()} ${path}`);
      }
    }
  }
  return [...failures].sort();
}