import { describe, expect, it } from "vitest";
import {
  boolValue,
  crateIndexPath,
  labelsFromVersion,
  matchesFilters,
  nativeStatus,
  parseVersionId,
  statusFromVersion,
  subjectFromVersion,
  versionFromIndexText,
  versionSubjectId,
  versionsFromIndexText,
} from "./index";

const config = {
  indexUrl: "https://index.crates.io",
  crateName: "demo-crate",
};

const stable = {
  name: "demo-crate",
  vers: "1.0.0",
  deps: [
    {
      name: "serde",
      req: "^1",
      features: ["derive"],
      optional: false,
      default_features: true,
      target: null,
      kind: "normal",
      package: null,
    },
  ],
  cksum: "abc123",
  features: { default: ["std"], std: [] },
  yanked: false,
  links: null,
  rust_version: "1.70",
};

const prerelease = {
  name: "demo-crate",
  vers: "1.1.0-beta.1",
  deps: [],
  cksum: "def456",
  features: {},
  yanked: false,
  links: null,
  rust_version: null,
};

const yanked = {
  name: "demo-crate",
  vers: "0.9.0",
  deps: [],
  cksum: "zzz999",
  features: {},
  yanked: true,
  links: "native",
  rust_version: "1.64",
};

const indexText = [yanked, stable, prerelease].map((record) => JSON.stringify(record)).join("\n");

describe("crate index paths", () => {
  it("matches Cargo sparse index layout", () => {
    expect(crateIndexPath("a")).toBe("/1/a");
    expect(crateIndexPath("ab")).toBe("/2/ab");
    expect(crateIndexPath("abc")).toBe("/3/a/abc");
    expect(crateIndexPath("serde")).toBe("/se/rd/serde");
  });
});

describe("crates version mapping", () => {
  it("maps Cargo index records to subjects", () => {
    const versions = versionsFromIndexText("demo-crate", indexText);
    const version = versions.find((item) => item.record.vers === "1.0.0");

    expect(versions).toHaveLength(3);
    expect(version?.latest).toBe(true);
    expect(version && nativeStatus(version)).toBe("latest");
    expect(version && statusFromVersion(version)).toBe("done");

    const subject = subjectFromVersion(config, version!);
    expect(subject.id).toBe("crates.version:demo-crate:1.0.0");
    expect(subject.kind).toBe("crates.version");
    expect(subject.title).toBe("crates.io version demo-crate 1.0.0");
    expect(subject.url).toBe("https://crates.io/crates/demo-crate/1.0.0");
    expect(subject.custom?.checksum).toBe("abc123");
    expect(subject.custom?.rust_version).toBe("1.70");
  });

  it("maps yanked and prerelease status", () => {
    const versions = versionsFromIndexText("demo-crate", indexText);
    const yankedVersion = versions.find((item) => item.record.vers === "0.9.0")!;
    const prereleaseVersion = versions.find((item) => item.record.vers === "1.1.0-beta.1")!;

    expect(nativeStatus(yankedVersion)).toBe("yanked");
    expect(statusFromVersion(yankedVersion)).toBe("cancelled");
    expect(nativeStatus(prereleaseVersion)).toBe("prerelease");
    expect(statusFromVersion(prereleaseVersion)).toBe("in-progress");
  });

  it("filters by local and list parameters", () => {
    const versions = versionsFromIndexText("demo-crate", indexText);
    expect(versions.filter((version) => matchesFilters({ ...config, yanked: true }, version, {}))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters({ ...config, query: "serde" }, version, {}))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters(config, version, { status: ["cancelled"] }))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters(config, version, { labels_all: ["1.70", "serde"] }))).toHaveLength(1);
  });

  it("finds versions and labels dependency metadata", () => {
    const version = versionFromIndexText("demo-crate", indexText, "1.0.0")!;
    expect(labelsFromVersion(config, version)).toEqual(["demo-crate", "1.0.0", "latest", "abc123", "1.70", "serde", "default", "std"]);
    expect(versionSubjectId("demo-crate", "1.0.0")).toBe("crates.version:demo-crate:1.0.0");
    expect(parseVersionId("crates.version:demo-crate:1.0.0", "fallback")).toEqual({ crateName: "demo-crate", version: "1.0.0" });
    expect(parseVersionId("1.0.0", "demo-crate")).toEqual({ crateName: "demo-crate", version: "1.0.0" });
  });
});

describe("env parsing", () => {
  it("parses booleans", () => {
    expect(boolValue("true", "CRATES_YANKED")).toBe(true);
    expect(boolValue("0", "CRATES_YANKED")).toBe(false);
    expect(boolValue(undefined, "CRATES_YANKED")).toBeUndefined();
    expect(() => boolValue("maybe", "CRATES_YANKED")).toThrow("CRATES_YANKED must be true or false");
  });
});
