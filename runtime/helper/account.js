'use strict';

// The desktop companion of AccountCenter in lib/client.js. This page is a
// self-contained fiction: no network requests, storage, credentials or real
// account actions live here. Its only data is the display name sent by main.
(() => {
  const root = document.getElementById('accountRoot')
  const topbar = document.getElementById('topbar')
  const userChip = document.getElementById('userChip')
  const avatar = document.getElementById('avatar')
  const userName = document.getElementById('userName')
  const signOut = document.getElementById('signOut')
  const suspended = document.getElementById('viewSuspended')
  const exited = document.getElementById('viewExited')
  const exitTitle = document.getElementById('exitTitle')
  const nameSpan = document.getElementById('nameSpan')
  const titleTail = document.getElementById('titleTail')
  const when = document.getElementById('when')
  const reviewButton = document.getElementById('reviewButton')
  const downloadButton = document.getElementById('downloadButton')
  const deleteButton = document.getElementById('deleteButton')
  const backButton = document.getElementById('backButton')
  const replayButton = document.getElementById('replayButton')
  const toast = document.getElementById('toast')
  const bridge = window.desktopAccount

  const openedAt = new Date()
  let view = 'suspended'
  let toastTimer = null
  let detachProfile = null

  // Same constraint as the in-page component: one bounded, plain-text label.
  function calmAccountName(value) {
    if (typeof value !== 'string') return ''
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64)
  }

  function setDisplayName(value) {
    const name = calmAccountName(value)
    userChip.hidden = name === ''
    userName.textContent = name
    userChip.title = name
    userChip.setAttribute('aria-label', 'Display name ' + name)
    avatar.textContent = name === '' ? '' : Array.from(name)[0].toUpperCase()
    nameSpan.hidden = name === ''
    nameSpan.textContent = name
    titleTail.textContent = name === '' ? 'Your account has been suspended' : ', your account has been suspended'
    when.textContent = openedAt.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  }

  function showToast(message) {
    if (toastTimer !== null) clearTimeout(toastTimer)
    toast.textContent = message
    toast.classList.add('is-visible')
    toastTimer = setTimeout(() => {
      toast.classList.remove('is-visible')
      toast.textContent = ''
      toastTimer = null
    }, 3800)
  }

  function clearToast() {
    if (toastTimer !== null) clearTimeout(toastTimer)
    toastTimer = null
    toast.classList.remove('is-visible')
    toast.textContent = ''
  }

  function setView(next) {
    view = next === 'exited' ? 'exited' : 'suspended'
    const isSuspended = view === 'suspended'
    if (!isSuspended) clearToast()
    root.dataset.view = view
    root.setAttribute('aria-labelledby', isSuspended ? 'dsh-claude-pet-account-title' : 'exitTitle')
    topbar.hidden = !isSuspended
    suspended.hidden = !isSuspended
    exited.hidden = isSuspended
    // Wait for the hidden attribute to take effect before moving focus.
    if (isSuspended) signOut.focus()
    else replayButton.focus()
  }

  function closeSheet() {
    if (bridge && typeof bridge.close === 'function') bridge.close()
  }

  function signOutToReality() {
    clearToast()
    setView('exited')
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (view === 'suspended') signOutToReality()
      else closeSheet()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(root.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => !element.closest('[hidden]') && element.getClientRects().length > 0)
    if (focusable.length === 0) {
      event.preventDefault()
      root.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  root.addEventListener('keydown', onKeyDown)
  signOut.addEventListener('click', signOutToReality)
  reviewButton.addEventListener('click', () => showToast('This is only the pet’s imagination — nothing was sent or changed. Choose Sign out to return.'))
  downloadButton.addEventListener('click', () => showToast('Nothing was downloaded or shared. This is only a fictional page from dsh-claude-pet.'))
  deleteButton.addEventListener('click', () => showToast('Nothing was deleted. This is only a fictional page from dsh-claude-pet. Choose Sign out to return.'))
  backButton.addEventListener('click', closeSheet)
  replayButton.addEventListener('click', () => {
    clearToast()
    setView('suspended')
  })

  setDisplayName('')
  if (bridge && typeof bridge.onProfile === 'function') detachProfile = bridge.onProfile(setDisplayName)
  // Start on the control that exits the fiction, just as the web sheet does.
  signOut.focus()
  window.addEventListener('pagehide', () => {
    clearToast()
    if (typeof detachProfile === 'function') detachProfile()
  })
})()
