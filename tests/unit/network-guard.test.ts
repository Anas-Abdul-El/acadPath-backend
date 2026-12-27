import {
  isAllowedPortalHost,
  isPrivateAddress,
  isPublicHost,
} from "../../src/libs/portal/network-guard.js";

// These rules stop a student from pointing the server's browser at internal services (SSRF).
describe("network guard", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "not-an-ip",
  ])("treats %s as private", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"])("treats %s as public", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });

  it.each(["localhost", "api.localhost", "db.internal", "printer.local", "[::1]", "127.0.0.1"])(
    "blocks the host %s without a DNS lookup",
    async (host) => {
      await expect(isPublicHost(host)).resolves.toBe(false);
    },
  );

  it("allows the portal's domain and subdomains, not lookalikes", () => {
    const allowed = ["liu.edu.lb"];
    expect(isAllowedPortalHost("liu.edu.lb", allowed)).toBe(true);
    expect(isAllowedPortalHost("Portal.LIU.edu.lb.", allowed)).toBe(true);
    expect(isAllowedPortalHost("evil-liu.edu.lb", allowed)).toBe(false);
    expect(isAllowedPortalHost("liu.edu.lb.evil.example", allowed)).toBe(false);
  });
});
