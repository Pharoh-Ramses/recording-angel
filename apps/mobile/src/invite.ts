import { sessionCode, shareToken } from "@angel/protocol";

export type Invite = { code: string; controls?: boolean } | { token: string };

// A QR code can supply an identifier, never an API endpoint or host permissions.
export function parseInvite(input: string, webOrigin: string): Invite | undefined {
  const value = input.trim();
  const plain = sessionCode.safeParse(value.replace(/[\s-]/g, "").toUpperCase());
  if (plain.success) return { code: plain.data };

  let path: string;
  if (value.startsWith(webOrigin + "/")) path = value.slice(webOrigin.length);
  else if (value.startsWith("recordingangel://")) path = value.slice("recordingangel:/".length);
  else if (/^exps?:\/\/[^/]+\/--\//.test(value)) path = value.slice(value.indexOf("/--/") + 3);
  else return;

  const code = sessionCode.safeParse(/^\/s\/([\da-z]+)\/?(?:[?#].*)?$/i.exec(path)?.[1].toUpperCase());
  if (code.success) return { code: code.data };
  const token = shareToken.safeParse(/^\/share\/?#(.+)$/.exec(path)?.[1]);
  if (token.success) return { token: token.data };
}
