import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';
import type { ServiceDescription } from '@theweave/api';

import { mossStyles } from '../../shared-styles.js';
import { serviceStyles } from './service-styles.js';
import { registrySwitch, renderServicePage } from './service-page.js';
import './service-access.js';

/** The Game Connections page of the Services dialog: direct connections between two players. */
@localized()
@customElement('moss-realtime-service')
export class MossRealtimeService extends LitElement {
  /** The registry's description of the service, with its switch. */
  @property({ attribute: false }) description: ServiceDescription | undefined;

  render() {
    return renderServicePage({
      title: msg('Game Connections'),
      switch: registrySwitch(this.description),
      note: msg(
        'Games can connect you to the players you play with, for fast matches. Those players can see your IP address only if you switch off Hide my IP address. Each game asks you first.',
      ),
      access: html`<moss-service-access serviceId="realtime"></moss-service-access>`,
    });
  }

  static styles = [
    mossStyles,
    serviceStyles,
    css`
      :host {
        display: flex;
      }
    `,
  ];
}
