import type {
  DeepLinkResult,
  ICommandRegistry,
  IDeepLinkService,
  ParsedDeepLink,
} from '@looma/plugin-sdk';

/**
 * F11: External `looma://` Deep Link Protocol Router.
 * Supports:
 *   - `looma://cmd/<commandId>?arg1=val1` (strictly requires `allowExternalDeepLink: true`)
 *   - `looma://open?path=D:/notes/demo.md` (dispatches registered `file.openFromDeepLink`)
 */
export class DeepLinkService implements IDeepLinkService {
  constructor(private readonly commands: ICommandRegistry) {}

  parse(rawUrl: string): ParsedDeepLink | null {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }

    if (url.protocol !== 'looma:') return null;

    const params: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      params[key] = value;
    });

    const host = url.hostname.toLowerCase();
    const pathname = url.pathname.replace(/^\/+/, '');

    if (host === 'cmd' && pathname) {
      return {
        rawUrl,
        action: 'cmd',
        target: decodeURIComponent(pathname),
        params,
      };
    }

    if (host === 'open') {
      const targetPath = params.path ?? decodeURIComponent(pathname);
      if (!targetPath) return null;
      return {
        rawUrl,
        action: 'open',
        target: targetPath,
        params,
      };
    }

    return null;
  }

  async handleUrl(rawUrl: string): Promise<DeepLinkResult> {
    const parsed = this.parse(rawUrl);
    if (!parsed) {
      return { ok: false, error: `Unsupported or malformed Looma URL: "${rawUrl}"` };
    }

    if (parsed.action === 'open') {
      if (!this.commands.has('file.openFromDeepLink')) {
        return {
          ok: false,
          parsed,
          error: 'No handler registered for "file.openFromDeepLink"',
        };
      }
      try {
        const result = await this.commands.execute(
          'file.openFromDeepLink',
          parsed.target,
          parsed.params,
        );
        return { ok: true, parsed, result };
      } catch (err) {
        return {
          ok: false,
          parsed,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const cmd = this.commands.get(parsed.target);
    if (!cmd) {
      return { ok: false, parsed, error: `Command not found: "${parsed.target}"` };
    }
    if (!cmd.descriptor.allowExternalDeepLink) {
      return {
        ok: false,
        parsed,
        error: `Command "${parsed.target}" is not allowlisted for external looma:// invocation`,
      };
    }

    try {
      const result = await this.commands.execute(parsed.target, parsed.params);
      return { ok: true, parsed, result };
    } catch (err) {
      return {
        ok: false,
        parsed,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
