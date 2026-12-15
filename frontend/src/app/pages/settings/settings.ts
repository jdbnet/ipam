import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBookOpen, lucideCheck, lucideCopy, lucideFileJson, lucidePlus, lucideUsers } from '@ng-icons/lucide';
import { FormField, FormRoot, disabled, form, required, submit } from '@angular/forms/signals';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { Api, errorMessage } from '../../core/api';
import type { ApiKeyRow } from '../../core/models';
import { Session, customLogo } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-settings',
  imports: [
    FormField,
    FormRoot,
    RouterLink,
    Logo,
    NgIcon,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmInputGroupImports,
    Confirm,
  ],
  providers: [provideIcons({ lucideBookOpen, lucideFileJson, lucideCopy, lucideCheck, lucidePlus, lucideUsers })],
  templateUrl: './settings.html',
})
export class Settings {
  readonly session = inject(Session);
  readonly customLogo = customLogo;
  private readonly api = inject(Api);

  readonly model = signal({ org_name: '', org_logo: '', accent_color: '#1ebe8a' });
  readonly settingsForm = form(this.model, (path) => {
    required(path.org_name, { message: 'Organisation name is required.' });
    disabled(path, () => !this.session.can('manage_settings'));
  });
  readonly error = signal('');
  readonly saving = signal(false);
  readonly copied = signal('');
  readonly baseUrl = `${location.origin}/api/v3`;
  readonly mcpUrl = `${location.origin}/mcp`;
  readonly mcpExample = `{
  "mcpServers": {
    "ipam": {
      "url": "${location.origin}/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}`;
  readonly keys = signal<ApiKeyRow[]>([]);
  readonly roles = signal<{ id: number; name: string }[]>([]);
  readonly keysError = signal('');
  readonly editorOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly draftName = signal('');
  readonly draftRole = signal(0);
  readonly formError = signal('');
  readonly savingKey = signal(false);
  readonly revealed = signal('');
  readonly pendingDelete = signal<ApiKeyRow | null>(null);

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(text);
      setTimeout(() => this.copied.set(''), 2000);
    } catch {
      toast.error('Copy failed');
    }
  }

  constructor() {
    void this.load();
    void this.loadKeys();
  }

  openCreate(): void {
    this.editingId.set(null);
    this.draftName.set('');
    this.draftRole.set(this.roles()[0]?.id ?? 0);
    this.formError.set('');
    this.editorOpen.set(true);
  }

  openEdit(key: ApiKeyRow): void {
    this.editingId.set(key.id);
    this.draftName.set(key.name);
    this.draftRole.set(key.role_id ?? 0);
    this.formError.set('');
    this.editorOpen.set(true);
  }

  async saveKey(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.draftName().trim() || !this.draftRole()) {
      this.formError.set('Name and role are required.');
      return;
    }
    this.savingKey.set(true);
    this.formError.set('');
    const body = { name: this.draftName().trim(), role_id: this.draftRole() };
    try {
      const editing = this.editingId();
      if (editing) {
        await this.api.updateApiKey(editing, body);
        toast.success('API key updated');
      } else {
        const created = await this.api.createApiKey(body);
        this.revealed.set(created.api_key);
        toast.success('API key created');
      }
      this.editorOpen.set(false);
      await this.loadKeys();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.savingKey.set(false);
    }
  }

  async regenerate(key: ApiKeyRow): Promise<void> {
    try {
      const result = await this.api.regenerateApiKey(key.id);
      this.revealed.set(result.api_key);
      await this.loadKeys();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const key = this.pendingDelete();
    if (!key) return;
    try {
      await this.api.deleteApiKey(key.id);
      toast.success(`Deleted ${key.name}`);
      await this.loadKeys();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.settingsForm, async () => {
      this.saving.set(true);
      try {
        const data = await this.api.updateSettings(this.model());
        this.model.set({
          org_name: data.org_name,
          org_logo: data.org_logo,
          accent_color: data.accent_color || '#1ebe8a',
        });
        if (data.org) {
          this.session.org.set({
            name: data.org.name,
            logo: data.org.logo,
            accent: data.org.accent_color || '#1ebe8a',
          });
          this.session.apply({
            logged_in: true,
            user: this.session.user() ?? undefined,
            permissions: this.session.permissions(),
            app_version: this.session.version(),
            org: data.org,
          });
        } else {
          await this.session.fetchMe();
        }
        toast.success('Settings saved');
      } catch (err) {
        this.error.set(errorMessage(err));
      } finally {
        this.saving.set(false);
      }
    });
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.settings();
      this.model.set({
        org_name: data.org_name,
        org_logo: data.org_logo,
        accent_color: data.accent_color || '#1ebe8a',
      });
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async loadKeys(): Promise<void> {
    try {
      const data = await this.api.apiKeys();
      this.keys.set(data.items ?? []);
      this.roles.set(data.roles ?? []);
    } catch (err) {
      this.keysError.set(errorMessage(err));
    }
  }
}
