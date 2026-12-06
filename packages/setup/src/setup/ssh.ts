/** The SSH tunnel people use to reach an instance that only listens on the server's localhost. */

/** Who and where a tunnel to this server logs in as. */
export interface SshTarget {
  user: string;
  host: string | null;
  /** Null for the default port 22, or when it is not known. */
  port: string | null;
}

/** Private ranges: RFC 1918, Tailscale's CGNAT 100.64.0.0/10, and IPv6 unique-local and link-local. */
const PRIVATE_ADDRESS =
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i;

const isPrivate = (address: string) => PRIVATE_ADDRESS.test(address);

/**
 * Builds the tunnel's login from the environment the setup runs in. The user is whoever ran sudo, else the current
 * user, else a placeholder (inside the image Docker sets neither); never a guess such as root, which cloud images
 * refuse. Host and port come from SSH_CONNECTION ("client port server port", which sudo drops). Behind NAT the
 * server only sees its private address, which the person never typed, so no host is suggested then.
 */
export function sshTarget(env: Record<string, string | undefined>): SshTarget {
  const fields = env.SSH_CONNECTION?.trim().split(/\s+/) ?? [];
  const client = fields[0];
  const server = fields[2];
  const port = fields[3];
  const behindNat = Boolean(server) && isPrivate(server ?? "") && !isPrivate(client ?? "");
  return {
    user: env.SUDO_USER || env.USER || env.LOGNAME || "<user>",
    host: client && server && !behindNat ? server : null,
    port: port && port !== "22" ? port : null,
  };
}

/**
 * Forwards the same port on both ends: the browser has to open http://localhost:<port>, the PUBLIC_URL and the only
 * origin the app accepts.
 */
export function sshTunnel(port: string, to: SshTarget): string {
  const portFlag = to.port ? `-p ${to.port} ` : "";
  return `ssh ${portFlag}-L ${port}:localhost:${port} ${to.user}@${to.host ?? "<server-address>"}`;
}

/**
 * The first start of a public domain stays private (PUBLIC_URL on localhost) until the owner's account exists,
 * created through a tunnel so nobody else can claim the instance first; then the domain goes live. The tunnel
 * command sits on its own `$ ` line so it can be copied whole.
 */
export function privateStart(p: { domain: string; port: string; ssh: SshTarget }) {
  const tunnel = sshTunnel(p.port, { ...p.ssh, host: p.domain });
  return {
    steps: [
      `From your computer, open a tunnel to this server:\n$ ${tunnel}`,
      `Open http://localhost:${p.port} and create your account: the first one owns the instance. It has to be port ${p.port} on your computer too: until ${p.domain} goes live, sign-up works only at that address.`,
    ],
  };
}
