import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';

import { mossStyles } from '../../shared-styles.js';
import '../profile/profile-settings.js';
import './language-settings.js';
import './appearance-settings.js';
import './notification-settings.js';
import './safety-settings.js';
import '../../voice/elements/voice-device-settings.js';
import './danger-zone-settings.js';
import '../../app/design-feedback/feedback-settings.js';

enum TabsState {
  Profile,
  Language,
  Appearance,
  Notifications,
  Voice,
  Safety,
  Feedback,
  DangerZone,
}

/**
 * @element moss-settings
 */
@localized()
@customElement('moss-settings')
export class MossSettings extends LitElement {
  @state()
  tabsState: TabsState = TabsState.Profile;

  /**
   * Lets the dashboard land on the Feedback tab before showing the dialog. The tab has
   * no button, because Moss's feedback service files public issues with the Moss team.
   */
  showFeedbackTab() {
    this.tabsState = TabsState.Feedback;
  }

  /** Lets a page with players lead to the list of blocked ones. */
  showSafetyTab() {
    this.tabsState = TabsState.Safety;
  }

  /** Lets a voice party lead to the choice of microphone and speaker. */
  showVoiceTab() {
    this.tabsState = TabsState.Voice;
  }

  renderProfile() {
    return html`<moss-profile-settings></moss-profile-settings>`;
  }

  renderLanguage() {
    return html`<moss-language-settings></moss-language-settings>`;
  }

  renderAppearance() {
    return html`<moss-appearance-settings></moss-appearance-settings>`;
  }

  renderNotifications() {
    return html`<moss-notification-sound-settings></moss-notification-sound-settings>`;
  }

  renderVoice() {
    return html`<voice-device-settings></voice-device-settings>`;
  }

  renderSafety() {
    return html`<moss-safety-settings></moss-safety-settings>`;
  }

  renderFeedback() {
    return html`<feedback-settings></feedback-settings>`;
  }

  renderDangerZone() {
    return html`<moss-danger-zone-settings></moss-danger-zone-settings>`;
  }

  renderContent() {
    switch (this.tabsState) {
      case TabsState.Profile:
        return this.renderProfile();
      case TabsState.Language:
        return this.renderLanguage();
      case TabsState.Appearance:
        return this.renderAppearance();
      case TabsState.Notifications:
        return this.renderNotifications();
      case TabsState.Voice:
        return this.renderVoice();
      case TabsState.Safety:
        return this.renderSafety();
      case TabsState.Feedback:
        return this.renderFeedback();
      case TabsState.DangerZone:
        return this.renderDangerZone();
    }
  }

  render() {
    return html`
      <div class="row items-center tab-bar flex-1">
        <button
          class="tab ${this.tabsState === TabsState.Profile ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Profile;
          }}
        >
          ${msg('Profile')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.Language ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Language;
          }}
        >
          ${msg('Language')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.Appearance ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Appearance;
          }}
        >
          ${msg('Appearance')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.Notifications ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Notifications;
          }}
        >
          ${msg('Notifications')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.Voice ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Voice;
          }}
        >
          ${msg('Voice')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.Safety ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.Safety;
          }}
        >
          ${msg('Safety')}
        </button>
        <button
          class="tab ${this.tabsState === TabsState.DangerZone ? 'tab-selected' : ''}"
          @click=${() => {
            this.tabsState = TabsState.DangerZone;
          }}
        >
          ${msg('Danger Zone')}
        </button>
      </div>
      <div class="column" style="margin-top: 20px; min-height: 380px; overflow-y: auto;">
        ${this.renderContent()}
      </div>
    `;
  }

  static styles = [
    mossStyles,
    css`
      /* Long translations wrap the tabs to a second row instead of cutting them off. */
      .tab-bar {
        flex-wrap: wrap;
      }
    `,
  ];
}
