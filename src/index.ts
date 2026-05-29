import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-crates-versions";
const VERSION = "0.1.0";
const SUBJECT_KIND = "crates.version";

interface Config {
  indexUrl: string;
  crateName: string;
  version?: string;
  yanked?: boolean;
  query?: string;
}

interface CrateDependency {
  name: string;
  req: string;
  features?: string[];
  optional?: boolean;
  default_features?: boolean;
  target?: string | null;
  kind?: string;
  package?: string | null;
}

interface CrateIndexRecord {
  name: string;
  vers: string;
  deps: CrateDependency[];
  cksum: string;
  features: Record<string, string[]>;
  yanked: boolean;
  links?: string | null;
  rust_version?: string | null;
  features2?: Record<string, string[]>;
  v?: number;
}

interface CrateVersion {
  record: CrateIndexRecord;
  latest: boolean;
  index_path: string;
}

interface ListResult {
  versions: CrateVersion[];
  next_cursor: string | null;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function boolValue(value: string | undefined, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (/^(1|true|yes)$/i.test(value)) return true;
  if (/^(0|false|no)$/i.test(value)) return false;
  throw new Error(`${name} must be true or false`);
}

function readConfig(): Config {
  const crateName = optionalEnv("CRATES_CRATE");
  if (!crateName) throw new Error("CRATES_CRATE is required");
  return {
    indexUrl: normalizeBaseUrl(optionalEnv("CRATES_INDEX_URL"), "https://index.crates.io"),
    crateName,
    version: optionalEnv("CRATES_VERSION"),
    yanked: boolValue(optionalEnv("CRATES_YANKED"), "CRATES_YANKED"),
    query: optionalEnv("CRATES_QUERY"),
  };
}

function crateIndexPath(crateName: string): string {
  const lower = crateName.toLowerCase();
  if (lower.length === 1) return `/1/${lower}`;
  if (lower.length === 2) return `/2/${lower}`;
  if (lower.length === 3) return `/3/${lower[0]}/${lower}`;
  return `/${lower.slice(0, 2)}/${lower.slice(2, 4)}/${lower}`;
}

function versionSubjectId(crateName: string, version: string): string {
  return `${SUBJECT_KIND}:${crateName}:${version}`;
}

function parseVersionId(id: string, fallbackCrateName: string): { crateName: string; version: string } {
  if (!id.startsWith(`${SUBJECT_KIND}:`)) {
    if (id.trim()) return { crateName: fallbackCrateName, version: id.trim() };
    throw new Error(`expected id '${SUBJECT_KIND}:<crate>:<version>', got '${id}'`);
  }
  const rest = id.slice(`${SUBJECT_KIND}:`.length);
  const split = rest.lastIndexOf(":");
  if (split < 1 || split === rest.length - 1) throw new Error(`expected id '${SUBJECT_KIND}:<crate>:<version>', got '${id}'`);
  return { crateName: rest.slice(0, split), version: rest.slice(split + 1) };
}

function isPrerelease(version: string): boolean {
  return /-[0-9A-Za-z.-]+$/.test(version);
}

function nativeStatus(version: CrateVersion): string {
  if (version.record.yanked) return "yanked";
  if (isPrerelease(version.record.vers)) return "prerelease";
  if (version.latest) return "latest";
  return "published";
}

function statusFromVersion(version: CrateVersion): SubjectStatus {
  const status = nativeStatus(version);
  if (status === "yanked") return "cancelled";
  if (status === "prerelease") return "in-progress";
  return "done";
}

function priorityFromVersion(version: CrateVersion): number | undefined {
  const status = nativeStatus(version);
  if (status === "yanked") return 3;
  if (status === "prerelease") return 2;
  if (status === "latest") return 5;
  if (status === "published") return 4;
  return undefined;
}

function labelsFromVersion(config: Config, version: CrateVersion): string[] {
  const record = version.record;
  const labels = new Set<string>([config.crateName, record.name, record.vers, nativeStatus(version), record.cksum]);
  for (const value of [
    record.links,
    record.rust_version,
    ...record.deps.map((dep) => dep.name),
    ...Object.keys(record.features ?? {}),
    ...Object.keys(record.features2 ?? {}),
  ]) {
    if (value) labels.add(String(value));
  }
  return [...labels];
}

function subjectFromVersion(config: Config, version: CrateVersion): Subject {
  const record = version.record;
  const now = new Date().toISOString();
  return {
    id: versionSubjectId(config.crateName, record.vers),
    kind: SUBJECT_KIND,
    title: `crates.io version ${config.crateName} ${record.vers}`,
    description: record.yanked ? `${config.crateName} ${record.vers} is yanked in the crates.io index` : `crates.io index entry for ${config.crateName} ${record.vers}`,
    status: statusFromVersion(version),
    created_at: now,
    updated_at: now,
    labels: labelsFromVersion(config, version),
    assignee: undefined,
    url: `https://crates.io/crates/${encodeURIComponent(config.crateName)}/${encodeURIComponent(record.vers)}`,
    native_status: nativeStatus(version),
    priority: priorityFromVersion(version),
    custom: {
      crate: config.crateName,
      canonical_name: record.name,
      version: record.vers,
      latest: version.latest,
      yanked: record.yanked,
      checksum: record.cksum,
      links: record.links,
      rust_version: record.rust_version,
      dependencies: record.deps,
      features: record.features,
      features2: record.features2,
      schema_version: record.v,
      index_path: version.index_path,
      index_url: config.indexUrl,
    },
  };
}

function matchesFilters(config: Config, version: CrateVersion, params: SubjectListParams): boolean {
  const subject = subjectFromVersion(config, version);
  if (config.version && version.record.vers !== config.version) return false;
  if (config.yanked !== undefined && version.record.yanked !== config.yanked) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function versionsFromIndexText(crateName: string, text: string, indexPath = crateIndexPath(crateName)): CrateVersion[] {
  const records = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CrateIndexRecord)
    .filter((record) => record.name.toLowerCase() === crateName.toLowerCase());
  const latestStable = [...records].reverse().find((record) => !record.yanked && !isPrerelease(record.vers));
  const latestFallback = [...records].reverse().find((record) => !record.yanked);
  const latestVersion = (latestStable ?? latestFallback)?.vers;
  return records.map((record) => ({ record, latest: Boolean(latestVersion && record.vers === latestVersion && !record.yanked), index_path: indexPath }));
}

function versionFromIndexText(crateName: string, text: string, version: string, indexPath = crateIndexPath(crateName)): CrateVersion | null {
  return versionsFromIndexText(crateName, text, indexPath).find((item) => item.record.vers === version) ?? null;
}

class CratesVersionsClient {
  constructor(private readonly config: Config) {}

  async requestText(path: string): Promise<string> {
    const headers = new Headers();
    headers.set("Accept", "text/plain, application/json;q=0.8, */*;q=0.1");
    headers.set("User-Agent", `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`);
    const response = await fetch(`${this.config.indexUrl}${path}`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`crates.io index ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return text;
  }

  async list(): Promise<ListResult> {
    const path = crateIndexPath(this.config.crateName);
    const text = await this.requestText(path);
    return { versions: versionsFromIndexText(this.config.crateName, text, path), next_cursor: null };
  }

  async get(crateName: string, version: string): Promise<CrateVersion> {
    const path = crateIndexPath(crateName);
    const text = await this.requestText(path);
    const result = versionFromIndexText(crateName, text, version, path);
    if (!result) throw new Error(`crate version not found: ${crateName}@${version}`);
    return result;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: CratesVersionsClient; config: Config } | null = null;
  const runtime = (): { client: CratesVersionsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new CratesVersionsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list();
      return {
        subjects: result.versions.filter((version) => matchesFilters(config, version, params)).map((version) => subjectFromVersion(config, version)),
        next_cursor: result.next_cursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const parsed = parseVersionId(params.id, config.crateName);
      return subjectFromVersion(config, await client.get(parsed.crateName, parsed.version));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["published", "latest", "prerelease", "yanked"],
        status_dispatch_hints: [
          { native_status: "published", status: "done" },
          { native_status: "latest", status: "done" },
          { native_status: "prerelease", status: "in-progress" },
          { native_status: "yanked", status: "cancelled" },
        ],
        custom_fields: ["crate", "canonical_name", "version", "latest", "yanked", "checksum", "links", "rust_version", "dependencies", "features", "features2", "schema_version", "index_path", "index_url"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { CratesVersionsClient, boolValue, crateIndexPath, labelsFromVersion, matchesFilters, nativeStatus, parseVersionId, priorityFromVersion, statusFromVersion, subjectFromVersion, versionFromIndexText, versionSubjectId, versionsFromIndexText };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "crates.io versions subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "CRATES_CRATE", description: "crates.io crate name.", required: true },
    { name: "CRATES_INDEX_URL", description: "Optional crates.io sparse index base URL. Defaults to https://index.crates.io.", required: false },
    { name: "CRATES_VERSION", description: "Optional local crate version filter.", required: false },
    { name: "CRATES_YANKED", description: "Optional local yanked filter, true or false.", required: false },
    { name: "CRATES_QUERY", description: "Optional local text query applied to list calls.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
