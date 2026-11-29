import { describe, expect, it } from "vitest";

import {
  classifyAddress,
  classifyHost,
  strictestClass,
} from "./destination-class.js";

describe("classifyAddress", () => {
  it.each([
    // IPv4 always denied
    ["0.0.0.0", "always_denied"],
    ["0.1.2.3", "always_denied"],
    ["169.254.169.254", "always_denied"],
    ["169.254.0.1", "always_denied"],
    ["224.0.0.1", "always_denied"],
    ["239.255.255.250", "always_denied"],
    ["240.0.0.1", "always_denied"],
    ["255.255.255.255", "always_denied"],
    // IPv4 private
    ["127.0.0.1", "private"],
    ["127.255.255.254", "private"],
    ["10.0.0.1", "private"],
    ["10.255.255.255", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["100.64.0.1", "private"],
    ["100.127.255.255", "private"],
    // IPv4 public, including range edges
    ["8.8.8.8", "public"],
    ["1.1.1.1", "public"],
    ["172.15.255.255", "public"],
    ["172.32.0.0", "public"],
    ["169.253.255.255", "public"],
    ["169.255.0.0", "public"],
    ["100.63.255.255", "public"],
    ["100.128.0.0", "public"],
    ["223.255.255.255", "public"],
    ["11.0.0.0", "public"],
    // IPv6
    ["::", "always_denied"],
    ["[::]", "always_denied"],
    ["::1", "private"],
    ["[::1]", "private"],
    ["fe80::1", "always_denied"],
    ["febf::1", "always_denied"],
    ["fe80::1%eth0", "always_denied"],
    ["2001:db8::1%eth0", "always_denied"],
    ["[2606:4700::1111%25en0]", "always_denied"],
    ["ff02::1", "always_denied"],
    ["fc00::1", "private"],
    ["fd12:3456::1", "private"],
    ["2001:db8::1", "public"],
    ["2606:4700::1111", "public"],
    // IPv6 forms that embed IPv4
    ["::ffff:127.0.0.1", "private"],
    ["[::ffff:7f00:1]", "private"],
    ["::ffff:169.254.169.254", "always_denied"],
    ["::ffff:a9fe:a9fe", "always_denied"],
    ["::ffff:8.8.8.8", "public"],
    ["::127.0.0.1", "private"],
    ["64:ff9b::10.0.0.1", "private"],
    ["64:ff9b::a9fe:a9fe", "always_denied"],
    ["2002:7f00:1::", "private"],
    ["2002:a9fe:a9fe::1", "always_denied"],
    ["2002:808:808::", "public"],
    ["2001:0:4136:e378::1", "always_denied"],
    ["::ffff:0:7f00:1", "private"],
    ["[::ffff:0:a9fe:a9fe]", "always_denied"],
    ["::ffff:0:808:808", "public"],
    ["64:ff9b:1::a9fe:a9fe", "always_denied"],
    ["64:ff9b:1:ffff::1", "always_denied"],
    ["fec0::1", "private"],
    ["feff::1", "private"],
    ["192.0.0.170", "private"],
    ["192.0.1.0", "public"],
    ["198.18.0.1", "private"],
    ["198.19.255.255", "private"],
    ["198.20.0.0", "public"],
    ["198.17.255.255", "public"],
  ])("classifies %s as %s", (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each([
    "example.com",
    "1.2.3",
    "1.2.3.4.5",
    "256.1.1.1",
    "01.2.3.4",
    "1.2.3.-4",
    ":::",
    "1::2::3",
    "12345::1",
    "g::1",
    "1:2:3:4:5:6:7:8:9",
    "",
  ])("does not treat %j as an address", (text) => {
    expect(classifyAddress(text)).toBeUndefined();
  });
});

describe("classifyHost", () => {
  it.each([
    ["localhost", "private"],
    ["LOCALHOST", "private"],
    ["app.localhost", "private"],
    ["127.0.0.1", "private"],
    ["[::1]", "private"],
    ["169.254.169.254", "always_denied"],
  ])("classifies %s as %s", (host, expected) => {
    expect(classifyHost(host)).toBe(expected);
  });

  it.each(["example.com", "localhost.example.com", "mylocalhost"])(
    "leaves the name %s to resolution",
    (host) => {
      expect(classifyHost(host)).toBeUndefined();
    },
  );
});

describe("strictestClass", () => {
  it("returns the most restrictive class", () => {
    expect(strictestClass([])).toBe("public");
    expect(strictestClass(["public", "private"])).toBe("private");
    expect(strictestClass(["private", "always_denied", "public"])).toBe(
      "always_denied",
    );
  });
});
