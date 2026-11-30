import {actions, badge, button, card, checkbox, field, group, heading, node, statusRow} from './settings-controls.mjs?v=2.12.9';
import {signingTestMarker} from './signing-notice.mjs?v=2.12.9';

const path = '/settings/signing';
const signingError = error => ({
  invalid_signing_settings: 'Select valid expiry and reminder days. The reminder must come before expiry.',
  signing_setup_required: 'Enter an API key, select an active Owner with a name and title, and enter a mailbox for test mode.',
  invalid_secret: 'Enter a valid SignWell API key.',
  settings_changed: 'Signing settings changed. Refresh and review your changes.'
})[error.code] || 'Signing settings could not be saved.';

export function signingSettings({content, banner, apiCall, modal, change, write, toast, refresh}) {
  const updateChip = ({config}) => refresh({liveSigning: config.enabled === true && config.mode === 'live'});
  return ({config, keySet, owners, lastCheck}) => {
    const enabled = checkbox('Enable signing', config.enabled, desired => {
      enabled.querySelector('input').checked = desired;
      enabled.querySelector('span').textContent = desired ? 'On' : 'Off';
    }, {switchControl:true});
    let mode = config.mode;
    const modeBadge = badge('');
    const owner = node('select', 'form-select');
    owner.add(new Option('Select an Owner', ''));
    for (const email of owners) owner.add(new Option(email === config.ownerEmail && config.ownerName
      ? config.ownerName : email, email));
    owner.value = owners.includes(config.ownerEmail) ? config.ownerEmail : '';

    const input = (value, type = 'text') => {
      const control = node('input', 'form-input');
      control.type = type;
      control.value = value;
      return control;
    };
    const account = input(owner.value);
    account.readOnly = true;
    const name = input(config.ownerName);
    const title = input(config.ownerTitle);
    name.maxLength = title.maxLength = 60;
    owner.addEventListener('change', () => {
      account.value = owner.value;
      if (owner.value !== config.ownerEmail) name.value = '';
      else name.value = config.ownerName;
    });
    const sender = input(config.senderName ?? "O'Ryan Event Center");
    sender.maxLength = 80;
    sender.required = true;
    const mailbox = input(config.testMailbox ?? '', 'email');
    mailbox.maxLength = 254;
    const mailboxField = field('Test mailbox', 'signing-test-mailbox', mailbox);
    mailboxField.append(node('small','muted','All test signing emails and codes go to this address.'));
    const expiry = input(config.expiryDays, 'number');
    expiry.min = '2';
    expiry.max = '365';
    const remind = input(config.remindBeforeDays, 'number');
    remind.min = '1';
    const setReminderLimit = () => { remind.max = String(Number(expiry.value) - 1); };
    expiry.addEventListener('input', setReminderLimit);
    setReminderLimit();

    const key = input('', 'password');
    key.autocomplete = 'new-password';
    key.placeholder = keySet ? 'Enter a replacement key' : 'Enter a SignWell API key';
    const keyField = field('SignWell API key', 'signing-key', key);
    const keyHint = node('small', 'muted', keySet ? 'Key saved · leave blank to keep it' : 'No key saved');
    keyHint.id = 'signing-key-hint';
    key.setAttribute('aria-describedby', keyHint.id);
    keyField.append(keyHint);

    const connection = node('p', 'muted');
    const renderCheck = result => {
      connection.textContent = result ? (result.ok ? 'Connected' : 'Failed · ' + (result.cause ?? 'Could not verify the connection')) +
        ' · ' + new Date(result.at).toLocaleString(undefined, {month:'short',day:'numeric',hour:'numeric',minute:'2-digit',
          timeZone:'America/Chicago'}) : 'Connection has not been checked.';
    };
    renderCheck(lastCheck);
    const check = button('Check connection', () => write(() => apiCall(path + '/test', 'POST'), null, result => {
      renderCheck(result);
      toast(result.ok ? 'SignWell connection verified.' : 'SignWell could not verify the connection.');
    }, signingError), {disabled: !keySet});

    const switchMode = button('', () => {
      const next = mode === 'test' ? 'live' : 'test';
      modal('Switch to ' + next + ' mode?', [node('p', '', 'Re-sign in as an Owner to apply this change. Existing requests retain their mode. ' +
        (next === 'live' ? 'New requests will use live signing.' : 'New test requests are not legally binding.'))],
      'Re-sign in', handle => write(() => apiCall(path, 'PUT', {mode:next}), handle, result => {
        mode = result.config.mode;
        updateChip(result);
        renderMode();
        handle.close(true);
        toast('Signing switched to ' + mode + ' mode.');
      }, signingError), false, 'Back');
    });
    function renderMode() {
      switchMode.textContent = mode === 'test' ? 'Switch to live' : 'Switch to test';
      modeBadge.textContent = mode === 'test' ? signingTestMarker : 'Live mode';
      modeBadge.className = 'badge badge-' + (mode === 'test' ? 'due' : 'paid');
    }
    renderMode();

    const save = button('Save settings', () => {}, {primary:true});
    save.type = 'submit';
    const form = node('form', 'signing-settings-fields-wrap');
    form.dataset.commandForm = 'true';
    form.addEventListener('submit', event => {
      event.preventDefault();
      const apiKey = key.value.trim();
      change(path, 'PUT', {enabled: enabled.querySelector('input').checked, ownerEmail: owner.value,
        senderName: sender.value.trim(), testMailbox: mailbox.value.trim(), ownerName: name.value, ownerTitle: title.value, expiryDays: Number(expiry.value), remindBeforeDays: Number(remind.value),
        ...(apiKey ? {apiKey} : {})}, {message:'Signing settings saved.', errorMessage:signingError, onSaved:updateChip});
    });
    const accountField = field('Account email (read-only)', 'signing-owner-email', account);
    accountField.append(node('small', 'muted', 'From the selected Owner account'));
    const reminderField = field('Remind before expiry (days)', 'signing-reminder', remind);
    reminderField.append(node('small', 'muted', 'Automatically emails the signer whose signature is pending.'));
    form.append(statusRow(node('strong', '', 'Enable signing'), enabled),
      group('signing-settings-fields',
        keyField,
        field('Sender display name','signing-sender',sender),mailboxField,
        field('Countersigning Owner', 'signing-owner', owner), field('Countersigner title', 'signing-title', title),
        accountField, field('Owner name on the contract', 'signing-name', name),
        field('Request expiry (days)', 'signing-expiry', expiry), reminderField),
      group('signing-connection-check', node('strong', '', 'Last connection check'), connection),
      actions(check, switchMode, save));
    content.replaceChildren(heading('Signing'), banner, card('Signing',
      node('p', 'muted', 'Send contracts for signature through SignWell.'), modeBadge, form));
  };
}
