import { Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, required, submit } from '@angular/forms/signals';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';

@Component({
  selector: 'app-settings',
  imports: [FormField, FormRoot, HlmButtonImports, HlmCardImports, HlmFieldImports, HlmInputImports],
  templateUrl: './settings.html',
})
export class Settings {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly model = signal({ org_name: '', org_logo: '', accent_color: '#1ebe8a' });
  readonly settingsForm = form(this.model, (path) => {
    required(path.org_name, { message: 'Organisation name is required.' });
  });
  readonly error = signal('');

  constructor() {
    void this.load();
  }

  async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.settingsForm, async () => {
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
