import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBookOpen, lucideCheck, lucideCopy, lucideFileJson, lucideKeyRound } from '@ng-icons/lucide';
import { FormField, FormRoot, disabled, form, required, submit } from '@angular/forms/signals';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { Api, errorMessage } from '../../core/api';
import { Session, customLogo } from '../../core/session';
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
    HlmFieldImports,
    HlmInputImports,
    HlmInputGroupImports,
  ],
  providers: [provideIcons({ lucideBookOpen, lucideFileJson, lucideCopy, lucideCheck, lucideKeyRound })],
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
  readonly baseUrl = `${location.origin}/api/v2`;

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
}
