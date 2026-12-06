import { describe, expect, test } from "bun:test";
import { boot, refuses } from "./support";

describe("outbound allowances", () => {
  test("unset, nothing extra is allowed", () => {
    const c = boot();
    expect([c.OUTBOUND_ALLOW_HOSTS, c.OUTBOUND_ALLOW_CIDRS]).toEqual([[], []]);
  });

  test("hosts are lower-cased and trimmed, ranges kept as written", () => {
    const c = boot({
      OUTBOUND_ALLOW_HOSTS: " *.Tail1234.ts.net , nas.example.com,",
      OUTBOUND_ALLOW_CIDRS: "100.64.0.0/10, fd7a:115c:a1e0::/48,192.168.1.20",
    });
    expect(c.OUTBOUND_ALLOW_HOSTS).toEqual(["*.tail1234.ts.net", "nas.example.com"]);
    expect(c.OUTBOUND_ALLOW_CIDRS).toEqual(["100.64.0.0/10", "fd7a:115c:a1e0::/48", "192.168.1.20"]);
  });

  test.each(["*", "*.net*", "10.0.0.5", "https://nas.example.com", "*.com"])("host %p is refused", (hosts) => {
    refuses({ OUTBOUND_ALLOW_HOSTS: hosts }, /OUTBOUND_ALLOW_HOSTS/);
  });

  test.each(["100.64.0.0/33", "fd7a::/129", "tailnet", "100.64.0.0/", "10.0.0.0/8x"])(
    "range %p is refused",
    (cidrs) => {
      refuses({ OUTBOUND_ALLOW_CIDRS: cidrs }, /OUTBOUND_ALLOW_CIDRS/);
    },
  );
});

describe("files and mail transport", () => {
  test("the files folder is an absolute path", () => {
    expect(boot({ FILES_DIR: "/data/files" }).FILES_DIR).toBe("/data/files");
    refuses({ FILES_DIR: "data/files" }, /FILES_DIR/);
  });

  test("SMTP takes smtp:// or smtps:// with the password percent-encoded", () => {
    for (const url of ["smtps://u:p@smtp.example.com:465", "smtp://u:abc%2Fdef@smtp.example.com:587"])
      expect(boot({ SMTP_URL: url }).SMTP_URL).toBe(url);
    refuses({ SMTP_URL: "https://smtp.example.com" }, /SMTP_URL/);
    // A raw "/" in the password (SES passwords are base64) is caught here, before the mailer starts.
    refuses(
      { SMTP_URL: "smtps://AKIA:abc/def+ghi@email-smtp.us-east-1.amazonaws.com:465" },
      /SMTP_URL: .*percent-encoded/,
    );
  });
});

describe("proxies and origins", () => {
  test("TRUSTED_PROXIES is unset by default and read as a trimmed list", () => {
    expect(boot().TRUSTED_PROXIES).toBeUndefined();
    expect(boot({ TRUSTED_PROXIES: " 10.0.0.0/8, 173.245.48.1,2400:cb00::/32 ," }).TRUSTED_PROXIES).toEqual([
      "10.0.0.0/8",
      "173.245.48.1",
      "2400:cb00::/32",
    ]);
  });

  test("EXTRA_TRUSTED_ORIGINS keeps origins only, without a trailing slash", () => {
    expect(boot().EXTRA_TRUSTED_ORIGINS).toBeUndefined();
    expect(
      boot({ EXTRA_TRUSTED_ORIGINS: " http://192.168.0.10:3000 , https://x.ts.net/, ," }).EXTRA_TRUSTED_ORIGINS,
    ).toEqual(["http://192.168.0.10:3000", "https://x.ts.net"]);
  });

  test.each(["x.ts.net", "https://x.ts.net/chat", "https://x.ts.net?q=1", "ftp://x.ts.net"])(
    "origin %p is refused",
    (entry) => refuses({ EXTRA_TRUSTED_ORIGINS: entry }, /EXTRA_TRUSTED_ORIGINS/),
  );
});
