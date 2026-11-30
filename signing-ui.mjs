import {openSigningEmbed} from './signwell-embed.mjs?v=2.12.8';
import {signingNotice, signingTestMarker} from './signing-notice.mjs?v=2.12.8';
import {balanceDueDate} from './due-date.mjs?v=2.12.8';
import {signingValues} from './signing-values.mjs?v=2.12.8';
import {button, group, node} from './settings-controls.mjs?v=2.12.8';
import {downloadDocument, mountDocuments} from './documents-ui.mjs?v=2.12.8';

export const signatureLabels = {
  preparing: 'Preparing contract', creating: 'Preparing signature request', draft: 'Checking signing fields',
  sending: 'Sending', sent: 'Sent to renter', viewed: 'Viewed', waiting: 'Waiting for center signature',
  finalizing: 'Saving signed PDF', completed: 'Signed', bounced: 'Email bounced', declined: 'Declined',
  cancelling: 'Confirming cancellation', cancelled: 'Cancelled', expired: 'Expired', failed: 'Failed to send'
};

const date = value => new Date(value).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago'
});

export function signingConfirmation({title, label, renter, action, opener,
  inputLabel = 'Reason', noticeAction, renterName, mode, backLabel = 'Cancel', explanation, noInput = false}) {
  const dialog = node('dialog', 'modal-dialog signing-dialog');
  const caption = node('h2', 'modal-title', title);
  caption.id = 'signature-action-title';
  dialog.setAttribute('aria-labelledby', caption.id);
  const reason = node(noticeAction ? 'textarea' : 'input', 'form-input');
  if (noticeAction) reason.rows = 2;
  reason.id = 'signature-reason';
  reason.required = true;
  reason.maxLength = 500;
  const reasonLabel = node('label', 'form-label', inputLabel);
  reasonLabel.htmlFor = reason.id;
  const hint = node('small', 'muted', 'The renter will see this');
  hint.id = 'signature-reason-hint';
  if (noticeAction) reason.setAttribute('aria-describedby', hint.id);
  const preview = node('p', 'signing-notice-body');
  const message = () => signingNotice(noticeAction, renterName, reason.value.trim() || '[Your reason will appear here.]', mode);
  if (noticeAction) reason.addEventListener('input', () => { preview.textContent = message().body; });
  const error = node('p', 'alert alert-warning');
  error.hidden = true;
  error.setAttribute('role', 'alert');
  const submit = button(label, () => {}, {primary:true});
  submit.type = 'submit';
  const cancel = button(backLabel, () => dialog.close());
  const form = node('form');
  form.dataset.commandForm = 'true';
  if (explanation) form.append(node('p', 'muted', explanation));
  if (mode === 'test') form.append(node('span', 'badge badge-due', signingTestMarker));
  if (!noInput) form.append(group('form-group', reasonLabel, ...(noticeAction ? [hint] : []), reason));
  if (noticeAction) {
    preview.textContent = message().body;
    form.append(group('notice-preview', node('h3', '', 'Renter email preview'),
      node('p', '', 'To: ' + (mode === 'test' ? 'Configured test mailbox' : renter)), node('p', '', 'Subject: ' + message().subject), preview));
  }
  form.append(error, group('modal-actions', cancel, submit));
  dialog.append(group('modal-header', caption), form);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (opener?.isConnected) opener.focus({preventScroll:true});
    else if (opener) document.querySelector('#bookingDocumentsMenuTrigger')?.focus({preventScroll:true});
  }, {once: true});
  dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
  dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    event.stopPropagation();
    if (submit.disabled || !noInput && !reason.value.trim()) return;
    submit.disabled = cancel.disabled = reason.disabled = true;
    error.hidden = true;
    try {
      await action(reason.value.trim());
      dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      submit.disabled = cancel.disabled = reason.disabled = false;
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  (noInput ? cancel : reason).focus();
}

export async function offerSigningReplacement({api, record, type, values, opener, onDone}) {
  const {request} = await api.signing(record.id);
  if (!request?.active) throw Error('The signature request changed. Refresh the booking and try again.');
  const requestId = crypto.randomUUID();
  signingConfirmation({title: 'Cancel and resend?', label: 'Cancel and resend', backLabel: 'Keep editing',
    renter: request.renterEmail, renterName: request.renterName, mode: request.mode, noticeAction:'replace', opener,
    explanation:'Cancel the existing request, save the changes, then send an updated agreement to the renter first.',
    action: async reason => {
      const result = await api.signingAction(record.id, 'replace', {id: request.id, reason, requestId,
        expectedRevision: record.revision, edit: {type, values}});
      if (result.id !== requestId) throw Error(result.error || 'Cancellation has not been confirmed.');
      onDone(result.error || 'Booking updated and replacement signature request started.');
    }
  });
}

export async function mountSigning({api, record, toast, body, onMount}) {
  if (!api.signing || record.type === 'Blackout') return;
  const menu = body.querySelector('#bookingDocumentsMenu');
  const trigger = body.querySelector('#bookingDocumentsMenuTrigger');
  const bar = body.querySelector('.primary-action-bar');
  const contract = [...body.querySelectorAll('.card-title')].find(title =>
    title.textContent === 'Contract & Documents')?.closest('.card');
  if (!menu || !bar || !contract) return;

  let state = await api.signing(record.id);
  const controller = new AbortController();
  const viewport = matchMedia('(max-width: 768px)');
  const area = node('section', 'card booking-spaced-card signature-card');
  let busy = false;
  let ownerConfirmation;
  let sendId;
  const menuItem = node('button', 'more-menu-item');
  menuItem.type = 'button';
  menuItem.tabIndex = -1;
  menuItem.setAttribute('role', 'menuitem');
  const reason = node('small', 'signature-menu-reason');
  reason.id = 'signature-menu-reason';
  const reference = menu.querySelector('[data-action="booking-0"]');

  function position() {
    if (!body.contains(bar)) return controller.abort();
    if (!state.request && !busy) return;
    const archiveNote = record.archived && bar.nextElementSibling?.matches('[data-booking-action-note]')
      ? bar.nextElementSibling : null;
    if (archiveNote) archiveNote.after(area);
    else if (viewport.matches) bar.after(area);
    else contract.before(area);
  }

  function missingDetails() {
    if (!record.rentalWindow?.start || !record.rentalWindow?.end) return 'Add rental start and end times before sending.';
    if (record.total == null) return 'Enter the agreed price before sending.';
    if (record.security && !signingValues(record).securityHours) return 'Enter the security hours in the price breakdown before sending.';
    return null;
  }
  async function update(name, extra = {}) {
    if (busy) return;
    busy = true;
    paint();
    try {
      const result = await api.signingAction(record.id, name, {id: state.request?.id, ...extra});
      if (name === 'sign-now') {
        const dialog = node('dialog','modal-dialog owner-signing-dialog');
        const heading = node('h2','modal-title','Countersign rental agreement');
        heading.id = 'owner-signing-title';
        dialog.setAttribute('aria-labelledby',heading.id);
        const close = button('Close',()=>dialog.close());
        const pane = node('div','owner-signing-pane');
        pane.id = 'owner-signing-pane';
        const status = node('p','muted',result.mode === 'test' ? signingTestMarker : '');
        status.setAttribute('role','status');
        dialog.append(group('owner-signing-header',heading,close),status,pane);
        document.body.append(dialog);
        dialog.addEventListener('close',()=>{
          ownerConfirmation = null;
          dialog.remove();
        },{once:true});
        dialog.showModal();
        let finished = false;
        const confirm = async signed => {
          if (finished || !dialog.open || !bar.isConnected) return;
          finished = true;
          pane.remove();
          const waiting = (signed ? 'Your countersignature has been submitted.' : 'Your response has been submitted.') +
            ' The ledger is checking the result. You can close this window.';
          status.textContent = waiting;
          ownerConfirmation = {id:state.request.id, status, waiting};
          try {
            const previous = state;
            await api.signingAction(record.id,'refresh',{id:previous.request.id});
            const next = await api.signing(record.id);
            if (bar.isConnected && state === previous) await applyPollResult(previous,next);
          } catch {
            // The booking card and scheduled checks continue after a failed refresh.
          }
        };
        const embedError = () => {
          if (!finished) status.textContent = 'The signing panel could not be loaded.';
        };
        try {
          await openSigningEmbed(pane,result.url,{completed:()=>confirm(true),declined:()=>confirm(false),error:embedError});
        } catch {
          embedError();
        }
        return;
      }
      const previous = state.current?.documentId;
      state = await api.signing(record.id);
      if (state.current?.documentId && state.current.documentId !== previous && bar.isConnected) {
        await mountDocuments(api, record.id, toast);
      }
      if (name === 'send' || name === 'replace') {
        const invitation = result.emails?.find(email=>email.kind === 'invitation');
        toast(result.error || (invitation?.state === 'sent' ? 'Signing invitation sent.'
          : invitation?.state === 'failed' ? 'Invitation failed. Use Resend email in the Signature card.'
          : 'Signature request started.'));
      } else if (name === 'remind') toast(result.error || (result.reminderState === 'sent'
        ? result.mode === 'test' ? 'Reminder sent to the test mailbox.' : 'Reminder sent.'
        : 'The reminder could not be confirmed.'));
      else if (name === 'resend') toast(result.emailSent ? 'Email sent.' : 'Email could not be confirmed.');
      else if (result.noticeState === 'failed') toast('Request closed. The renter email could not be confirmed.');
      return result;
    } finally {
      busy = false;
      if (bar.isConnected) paint();
    }
  }

  const confirmSchedule = balanceDueDate(record.date, api.today) < api.today;
  function send(name = 'send', reason, scheduleConfirmed = false) {
    sendId ??= crypto.randomUUID();
    return update(name, {requestId: sendId, expectedRevision: record.revision, values: {...signingValues(record), ...(scheduleConfirmed ? {confirmSchedule:true} : {})}, reason})
      .then(result => { if (result) sendId = null; });
  }

  function run(action) { return action().catch(error => toast(error.message)); }
  function confirmSend(opener) {
    if (!state.current && !confirmSchedule) return run(() => send());
    const label = state.current ? 'Send revised agreement' : 'Send for signature';
    const messages = [];
    if (state.current) messages.push('The previous signed agreement stays current until both parties sign the revised agreement.');
    if (confirmSchedule) messages.push('The payment deadline has passed. Continue only after reviewing and confirming the payment schedule.');
    signingConfirmation({title:label + '?', label, opener, backLabel:'Keep editing', noInput:true, mode:state.mode,
      explanation:messages.join(' '), action:() => send('send', undefined, confirmSchedule)});
  }
  menuItem.addEventListener('click', () => {
    trigger?.focus({preventScroll:true});
    confirmSend(trigger);
  });
  function confirm(name, opener) {
    const {mode, renterEmail, renterName, ownerName} = state.request;
    const [title, label, summary] = {
      decline: ['Decline to countersign?', 'Decline and cancel request',
        'This cancels the signature request. The renter’s signature remains on record and the agreement stays incomplete.'],
      cancel: ['Cancel signature request?', 'Cancel signature request',
        'The current signing link will stop working. You can send a new request from the booking.'],
      replace: ['Cancel and resend?', 'Cancel and resend',
        ownerName + ' is unavailable. The replacement will go to the renter first, then to the newly selected Owner.']
    }[name];
    signingConfirmation({title, label, renter:renterEmail, renterName, opener, mode, noticeAction:name, backLabel:'Keep request',
      explanation:summary + (name === 'replace' && confirmSchedule
        ? ' The payment deadline has passed. Confirm the payment schedule before resending.' : ''),
      action: reason => name === 'replace' ? send(name, reason, confirmSchedule) : update(name, {reason})});
  }
  function paint() {
    const current = state.request;
    if (state.current) {
      const contractBadge = contract.querySelector('.card-header .badge');
      if (contractBadge) contractBadge.textContent = 'Signed';
      const bookingBadge = [...body.querySelectorAll('.booking-header-card .badge')]
        .find(badge => badge.textContent.startsWith('Contract '));
      if (bookingBadge) bookingBadge.textContent = 'Contract signed';
    }
    const disabled = state.reason || missingDetails();
    menuItem.textContent = busy && !current ? 'Sending…' : state.current ? 'Send revised agreement' : 'Send for signature';
    menuItem.disabled = busy || !!disabled;
    reason.textContent = disabled || '';
    reason.hidden = !disabled;
    if (disabled) menuItem.setAttribute('aria-describedby', reason.id);
    else menuItem.removeAttribute('aria-describedby');
    if (!current && !busy) {
      area.remove();
      return;
    }
    if (!body.contains(area)) position();
    area.replaceChildren();
    const title = node('h2', 'card-title', 'Signature');
    const invitation = current?.emails?.find(email=>email.kind === 'invitation');
    const label = current?.status === 'completed' && current.mode === 'test' ? 'Test completed'
      : current?.status === 'sent' && invitation?.state === 'failed' ? 'Invitation failed'
      : current?.cancelTarget === 'declined' && current.status === 'declined' ? 'Center declined to countersign'
      : current?.status === 'cancelled' ? 'Request cancelled' : signatureLabels[current?.status] || 'Sending';
    const tone = current?.status === 'completed' ? 'paid' : current?.status === 'cancelled' ? 'blocked'
      : current?.error || invitation?.state === 'failed' && current?.status === 'sent' || ['bounced', 'declined', 'expired', 'failed'].includes(current?.status) ? 'overdue' : 'due';
    area.append(group('card-header', title, node('span', 'badge badge-' + tone, label)));
    if ((current?.mode ?? state.mode) === 'test') area.append(node('span', 'badge badge-due', signingTestMarker));
    if (!current) return;
    if (current.mode === 'test' && state.mode === 'live') area.append(node('p', 'muted',
      'Signing is currently in live mode. This earlier request is still a test.'));
    if (state.current && state.current.id !== current.id) area.append(node('p', 'muted', 'The previous signed agreement stays current until a revised agreement is signed.'));
    if (current.error) area.append(node('p', 'alert alert-warning', current.error));
    if (state.failedNotice || current.noticeState === 'sending') area.append(
      node('p', 'alert alert-warning', 'The renter notice has not been confirmed.'));
    const pendingSigner = current.renterSignedAt ? current.ownerName : current.renterName;
    const descriptions = {
      preparing: 'Preparing the contract for signature.',
      creating: 'Preparing the signature request in SignWell.',
      draft: 'Checking the required signature and check-off fields.',
      sending: 'Sending the signature request.',
      sent: invitation?.state === 'sent' ? 'Invitation sent to ' +
        (current.mode === 'test' ? 'the configured test mailbox.' : current.renterName + '.')
        : invitation?.state === 'failed' ? 'The invitation could not be confirmed. You can resend it below.'
        : 'The agreement is ready and the invitation is being prepared.',
      viewed: current.renterName + ' opened the agreement' + (current.viewedAt ? ' · ' + date(current.viewedAt) : '') + '.',
      waiting: 'Waiting on ' + current.ownerName + '. Renter signed ' + date(current.renterSignedAt || current.createdAt) +
        ' and completed all required check-off lines.',
      finalizing: 'Both signatures are complete. Saving the signed PDF.',
      completed: current.mode === 'test' ? 'Both test signatures are complete.'
        : 'Both signatures are complete. The signed PDF and audit page are saved in the booking’s Drive folder.',
      bounced: 'The invitation to ' + current.renterEmail + ' bounced. Correct the renter email to send a new request.',
      declined: current.cancelTarget === 'declined' ? 'The center declined to countersign.' : current.renterName + ' declined to sign.',
      cancelling: 'Waiting for SignWell to confirm cancellation.',
      cancelled: 'The signing link was cancelled.',
      expired: 'The signing request expired while waiting on ' + pendingSigner + '.',
      failed: 'The signature request could not be sent.'
    };
    area.append(node('p', '', descriptions[current.status]));
    const timeline = node('ol', 'signature-timeline');
    for (const [name, email, detail] of [
      [current.renterName + ' · Renter', current.renterEmail, current.renterSignedAt
        ? 'Signed ' + date(current.renterSignedAt) + ' · All required check-off lines completed'
        : current.viewedAt ? 'Viewed ' + date(current.viewedAt) : 'Signs first'],
      [current.ownerName + ' · Center', current.ownerEmail, current.ownerSignedAt
        ? 'Countersigned ' + date(current.ownerSignedAt) : current.cancelTarget === 'declined'
          ? 'Declined to countersign' : 'Countersigns after the renter']
    ]) {
      const item = node('li');
      item.append(node('strong', '', name), node('small', 'muted', email + ' · ' + detail));
      timeline.append(item);
    }
    area.append(timeline);
    const activity = group('signature-activity');
    if (current.openedAt) activity.append(node('p','muted','Link opened · '+date(current.openedAt)));
    if (current.verifiedAt) activity.append(node('p','muted','Code verified · '+date(current.verifiedAt)));
    for (const email of [...(current.emails ?? []),...(state.previousFailedEmails ?? [])]) {
      const labels = {sent:'sent',failed:'failed',sending:'sending'};
      const entry = group('signature-email-event',node('span','muted',email.label+' '+labels[email.state]+' · '+date(email.at)));
      if (email.kind && email.state === 'failed') entry.append(button('Resend email',
        ()=>run(()=>update('resend',{id:email.requestId ?? current.id,kind:email.kind})),{disabled:busy}));
      activity.append(entry);
    }
    if (activity.childElementCount) area.append(activity);
    if (current.active || current.status === 'expired') {
      const days = Math.round((Date.parse(current.expiresAt) - Date.parse(current.createdAt)) / 86400000);
      const schedule = group('signature-schedule', node('p', '', (current.status === 'expired' ? 'Expired ' : 'Expires ') +
        date(current.expiresAt) + ' · ' + days + ' days after sending'));
      {
        if (current.status === 'bounced') schedule.append(node('p', 'muted', 'Automatic reminder on hold until the renter’s email is corrected.'));
        else if (current.automaticRemindedAt) schedule.append(node('p', 'muted', 'Automatic reminder sent to ' +
          (current.renterSignedAt && current.renterSignedAt <= current.automaticRemindedAt ? current.ownerName : current.renterName) +
          ' · ' + date(current.automaticRemindedAt)));
        else if (current.status !== 'expired') schedule.append(node('p', 'muted',
          'Automatic reminder scheduled for ' + pendingSigner + ' · ' + date(current.remindAt)));
      }
      area.append(schedule);
    }
    if (!current.ownerAvailable && current.status === 'waiting') area.append(node('p', 'alert alert-warning',
      current.ownerName + ' is unavailable. Another Owner can select a new countersigner in Settings and send a new request.'));
    if (current.reason) area.append(node('p', 'muted', (current.noticeState === 'sent' ? 'Renter notified. ' : '') + 'Reason: ' + current.reason));
    const controls = group('signature-actions');
    const control = (label, action, confirmAction = false) => {
      const element = button(label, () => confirmAction ? confirm(action, element) : run(() => update(action)), {disabled: busy});
      controls.append(element);
    };
    if (current.canCountersign) {
      control('Sign now', 'sign-now');
      control('Decline to countersign', 'decline', true);
    }
    if (['sent', 'viewed'].includes(current.status) ||
        current.status === 'waiting' && current.ownerAvailable) control('Send reminder', 'remind');
    if (['draft', 'sent', 'viewed', 'waiting', 'bounced'].includes(current.status)) {
      control('Cancel signature request', 'cancel', true);
      if (!current.ownerAvailable && current.canManage && state.canReplaceOwner && !missingDetails()) control('Cancel and resend', 'replace', true);
    }
    if (current.status === 'bounced') {
      const edit = button('Correct email', () => {}, {disabled: busy});
      edit.dataset.bookingAction = 'contact';
      edit.dataset.bookingId = record.id;
      controls.append(edit);
    }
    if (!current.ownerAvailable && current.canManage && !state.canReplaceOwner && current.status === 'waiting') {
      const link = node('a', 'btn btn-quiet', 'Choose countersigner in Settings');
      link.href = '#/settings/signing';
      controls.append(link);
    }
    if (current.status === 'creating' && current.error && current.canManage) {
      const match = button('Match SignWell draft', () => {
        signingConfirmation({title:'Match SignWell draft', label:'Match draft', opener:match,
          inputLabel:'ID of the SignWell draft named “Rental agreement · ' + current.id + '”',
          action:providerId => update('reconcile', {providerId})});
      }, {disabled: busy});
      controls.append(match);
    }
      if (['failed', 'cancelled', 'expired', 'declined'].includes(current.status) && !disabled) {
      const retry=button(current.status === 'failed' ? 'Try again' : 'Resend', () => confirmSend(retry), {disabled: busy});
      controls.append(retry);
    }
    if (state.current?.documentId) controls.append(button('Open signed PDF',
      () => run(() => downloadDocument(api, state.current.documentId, toast)), {disabled: busy}));
    area.append(controls);
  }
  try {
    paint();
  } catch (error) {
    area.remove();
    throw error;
  }
  reference?.after(menuItem, reason);
  menu.parentElement.hidden = false;
  onMount(()=>{
    viewport.addEventListener('change', position, {signal: controller.signal});
    window.addEventListener('hashchange', () => controller.abort(), {once: true, signal: controller.signal});
    let ticks = 0;
    let polling = false;
    const interacting = () => area.contains(document.activeElement) ||
      document.querySelector('.signing-dialog[open]') || menu.hasAttribute('open');
    async function applyPollResult(previous, next) {
      const request = next.request;
      if (ownerConfirmation && request?.id === ownerConfirmation.id) {
        ownerConfirmation.status.textContent = request.status === 'completed' ? 'Countersignature confirmed.'
          : request.status === 'declined' ? 'Decline confirmed.'
          : request.active ? ownerConfirmation.waiting
          : 'This signature request has closed. You can close this window and check the Signature card for details.';
      }
      if (JSON.stringify(next) === JSON.stringify(previous)) return;
      state = next;
      paint();
      if (next.current?.documentId && next.current.documentId !== previous.current?.documentId) {
        await mountDocuments(api, record.id, toast);
      }
    }
    const poll = setInterval(async () => {
      if (!bar.isConnected) return controller.abort();
      ticks++;
      const activating = ['draft','sending'].includes(state.request?.status);
      const fastCheck = activating && !state.request.error;
      const waiting = ['sent','viewed','bounced','waiting','finalizing'].includes(state.request?.status);
      const checkProvider = activating || waiting && (ownerConfirmation || ticks % 6 === 0);
      if (!state.request?.active || busy || polling || document.hidden ||
          (!fastCheck && ticks % 3 !== 0) || (!activating && interacting())) return;
      const previous = state;
      polling = true;
      try {
        if (checkProvider) {
          await api.signingAction(record.id,'refresh',{id:previous.request.id});
        }
        const next = await api.signing(record.id);
        if (!bar.isConnected || busy || state !== previous || interacting()) return;
        await applyPollResult(previous,next);
      } catch {
        // Keep the displayed state and retry from the ledger on the next tick.
      } finally {
        polling = false;
      }
    }, 10000);
    controller.signal.addEventListener('abort', () => clearInterval(poll), {once:true});
  });
}
