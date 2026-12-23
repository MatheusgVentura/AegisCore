// Estado Global do AegisCore
let state = {
  entries: [],
  filter: '',
  categoryFilter: 'all',
  folderFilter: null,
  sortBy: 'manual',
  viewMode: 'list',
  selectedEntryId: null,
  drawerPassVisible: false,
  drawerNoteVisible: false,
  drawerHistoryOpen: false,
  drawerRevealedFields: {},
  drawerRevealedHistory: {},
  sidebarCollapsed: false,
  toastUndoCallback: null,
  clipboardTimer: null,
  pendingDeleteId: null,
  pendingDeleteMode: 'trash',
  draggedId: null,
  totpTokens: {},
  totpInterval: null,
  healthData: null,
  settings: {
    auto_lock_minutes: 5,
    clipboard_clear_seconds: 15,
    minimize_to_tray: true,
    autotype_press_enter: true,
    autotype_delay_ms: 500,
    view_mode: 'list',
    fetch_favicons: false,
    auto_check_updates: true,
    sort_by: 'manual',
  },
  generatorMode: 'password',
  inactivityTimer: null,
  lastActivityThrottle: 0,
  pendingCompanionCode: null,
  paletteOpen: false,
  paletteItems: [],
  paletteIndex: 0,
  updateInfo: null,
  updateDownloading: false,
  activeVault: { id: 'default', name: 'Cofre Principal', file: 'vault.enc' },
  vaults: [],
};

// Comunicação com API Python
async function callApi(fnName, ...args) {
  if (!window.pywebview || !window.pywebview.api) {
    console.error('API AegisCore indisponível.');
    return null;
  }
  try {
    return await window.pywebview.api[fnName](...args);
  } catch (err) {
    console.error(`Erro ao chamar ${fnName}:`, err);
    throw err;
  }
}

// Inicialização da Aplicação
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  if (window.pywebview && window.pywebview.api) {
    initApp();
  } else {
    window.addEventListener('pywebviewready', initApp);
  }
});

async function initApp() {
  await loadSettings();
  setupInactivityListeners();
  loadAppVersionLabel();

  const status = await callApi('check_vault_status');
  if (!status) return;

  if (status.vaults) state.vaults = status.vaults;
  if (status.active_vault) state.activeVault = status.active_vault;
  syncVaultSelectors();

  const panelUnlock = document.getElementById('panel-unlock');
  const panelUnlockWrap = document.getElementById('panel-unlock-wrap');
  const panelSetup = document.getElementById('panel-setup');

  if (status.exists) {
    if (panelUnlockWrap) panelUnlockWrap.style.display = 'flex';
    panelUnlock.style.display = 'block';
    panelSetup.style.display = 'none';
    document.getElementById('input-unlock-pass').focus();
  } else {
    if (panelUnlockWrap) panelUnlockWrap.style.display = 'none';
    panelUnlock.style.display = 'none';
    panelSetup.style.display = 'block';
    document.getElementById('input-setup-pass').focus();
  }

  // Monitora solicitações de pareamento em background a cada 4 segundos
  setInterval(loadCompanionStatus, 4000);
}

function switchView(viewName) {
  const viewCreds = document.getElementById('view-credentials');
  const viewHealth = document.getElementById('view-health');
  const btnHealth = document.getElementById('btn-sidebar-health');

  if (viewName === 'health') {
    if (viewCreds) viewCreds.style.display = 'none';
    if (viewHealth) viewHealth.style.display = 'flex';
    document.querySelectorAll('.nav-item[data-category]').forEach((i) => i.classList.remove('active'));
    if (btnHealth) btnHealth.classList.add('active');
    updateHealthHud();
  } else {
    if (viewHealth) viewHealth.style.display = 'none';
    if (viewCreds) viewCreds.style.display = 'flex';
    if (btnHealth) btnHealth.classList.remove('active');
    document.querySelectorAll('.nav-item[data-category]').forEach((i) => {
      if (i.getAttribute('data-category') === state.categoryFilter) {
        i.classList.add('active');
      } else {
        i.classList.remove('active');
      }
    });
    renderCards();
  }
}
window.switchView = switchView;

async function setCategory(cat) {
  state.categoryFilter = cat;
  state.folderFilter = null;
  switchView('credentials');
  document.querySelectorAll('.nav-item[data-category]').forEach((i) => {
    if (i.getAttribute('data-category') === cat) {
      i.classList.add('active');
    } else {
      i.classList.remove('active');
    }
  });
  document.querySelectorAll('.nav-item[data-folder]').forEach((i) => i.classList.remove('active'));
  document.querySelectorAll('.filter-pill').forEach((p) => {
    if (p.getAttribute('data-filter') === cat) {
      p.classList.add('active');
    } else {
      p.classList.remove('active');
    }
  });

  if (['weak', 'reused', 'strong', 'sem_totp'].includes(cat) && !state.healthData) {
    await updateHealthHud();
  }
  renderCards();
}

function setFolderFilter(folderName) {
  state.categoryFilter = 'all';
  state.folderFilter = folderName;
  switchView('credentials');
  document.querySelectorAll('.nav-item[data-category]').forEach((i) => i.classList.remove('active'));
  document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.nav-item[data-folder]').forEach((i) => {
    i.classList.toggle('active', i.getAttribute('data-folder') === folderName);
  });
  renderCards();
}

function filterByHealthIssue(issue) {
  setCategory(issue);
}
window.filterByHealthIssue = filterByHealthIssue;

function setupEventListeners() {
  // Desbloqueio
  document.getElementById('unlock-form').addEventListener('submit', handleUnlock);
  document.getElementById('btn-submit-unlock').addEventListener('click', handleUnlock);

  // Alternar senha no unlock
  document.getElementById('btn-toggle-unlock-pass').addEventListener('click', () => {
    const input = document.getElementById('input-unlock-pass');
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  // Configuração inicial
  document.getElementById('setup-form').addEventListener('submit', handleSetup);
  document.getElementById('btn-submit-setup').addEventListener('click', handleSetup);
  document.getElementById('input-setup-pass').addEventListener('input', (e) => {
    updateEntropyMeter(e.target.value, 'setup-meter-fill', 'setup-meter-label', 'setup-meter-bits');
  });

  // Ações da Sidebar
  document.getElementById('btn-sidebar-gen').addEventListener('click', openGenModal);
  document.getElementById('btn-sidebar-lock').addEventListener('click', handleLock);

  const btnHealth = document.getElementById('btn-sidebar-health');
  if (btnHealth) {
    btnHealth.addEventListener('click', () => switchView('health'));
  }

  const btnBackCreds = document.getElementById('btn-back-to-credentials');
  if (btnBackCreds) {
    btnBackCreds.addEventListener('click', () => switchView('credentials'));
  }

  const btnIo = document.getElementById('btn-sidebar-io');
  if (btnIo) btnIo.addEventListener('click', openIoModal);

  const btnSettings = document.getElementById('btn-sidebar-settings');
  if (btnSettings) btnSettings.addEventListener('click', openSettingsModal);

  const btnCloseSettings = document.getElementById('btn-close-settings-modal');
  if (btnCloseSettings) btnCloseSettings.addEventListener('click', closeSettingsModal);

  const btnCancelSettings = document.getElementById('btn-cancel-settings');
  if (btnCancelSettings) btnCancelSettings.addEventListener('click', closeSettingsModal);

  const btnSaveSettings = document.getElementById('btn-save-settings');
  if (btnSaveSettings) btnSaveSettings.addEventListener('click', handleSaveSettings);

  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleSaveSettings();
    });
  }

  // Navegação na Sidebar
  document.querySelectorAll('.nav-item[data-category]').forEach((item) => {
    item.addEventListener('click', () => {
      setCategory(item.getAttribute('data-category'));
    });
  });

  // Pílulas de Filtro
  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      setCategory(pill.getAttribute('data-filter'));
    });
  });

  // Filtros rápidos a partir dos cartões de métricas do Dashboard de Saúde
  const metricWeak = document.getElementById('card-metric-weak');
  if (metricWeak) metricWeak.addEventListener('click', () => filterByHealthIssue('weak'));
  const metricReused = document.getElementById('card-metric-reused');
  if (metricReused) metricReused.addEventListener('click', () => filterByHealthIssue('reused'));
  const metricTotp = document.getElementById('card-metric-totp');
  if (metricTotp) metricTotp.addEventListener('click', () => filterByHealthIssue('totp'));
  const metricStrong = document.getElementById('card-metric-strong');
  if (metricStrong) metricStrong.addEventListener('click', () => filterByHealthIssue('strong'));

  // Modal Importar / Exportar
  const btnCloseIo = document.getElementById('btn-close-io-modal');
  if (btnCloseIo) btnCloseIo.addEventListener('click', closeIoModal);
  const tabImport = document.getElementById('tab-btn-import');
  if (tabImport) tabImport.addEventListener('click', () => switchIoTab('import'));
  const tabExport = document.getElementById('tab-btn-export');
  if (tabExport) tabExport.addEventListener('click', () => switchIoTab('export'));

  const btnBrowseCsv = document.getElementById('btn-browse-csv');
  if (btnBrowseCsv) btnBrowseCsv.addEventListener('click', handleBrowseCsv);

  const fileInputCsv = document.getElementById('file-input-csv');
  if (fileInputCsv) fileInputCsv.addEventListener('change', handleFileInputCsv);

  const btnExportCsv = document.getElementById('btn-export-csv-action');
  if (btnExportCsv) btnExportCsv.addEventListener('click', handleExportCsv);

  // Backup Automático Criptografado (Google Drive / OneDrive) & Restaurar .enc
  const btnSelectAutoBackup = document.getElementById('btn-select-auto-backup');
  if (btnSelectAutoBackup) btnSelectAutoBackup.addEventListener('click', handleSelectAutoBackupDir);
  const btnRunAutoBackup = document.getElementById('btn-run-auto-backup-now');
  if (btnRunAutoBackup) btnRunAutoBackup.addEventListener('click', handleRunAutoBackupNow);
  const btnClearAutoBackup = document.getElementById('btn-clear-auto-backup');
  if (btnClearAutoBackup) btnClearAutoBackup.addEventListener('click', handleClearAutoBackupDir);
  const btnRestoreSetup = document.getElementById('btn-restore-vault-setup');
  if (btnRestoreSetup) btnRestoreSetup.addEventListener('click', handleRestoreVaultFile);
  const btnRestoreIo = document.getElementById('btn-restore-vault-io');
  if (btnRestoreIo) btnRestoreIo.addEventListener('click', handleRestoreVaultFile);

  // Backup Portátil Criptografado (.aegis) v3.1
  const chkAegisVaultKey = document.getElementById('aegis-export-use-vault-key');
  if (chkAegisVaultKey) {
    chkAegisVaultKey.addEventListener('change', () => {
      const wrap = document.getElementById('aegis-export-custom-pass-wrap');
      if (wrap) wrap.style.display = chkAegisVaultKey.checked ? 'none' : 'block';
    });
  }
  const btnExportAegis = document.getElementById('btn-export-aegis');
  if (btnExportAegis) btnExportAegis.addEventListener('click', handleExportAegisBackup);
  const btnImportAegis = document.getElementById('btn-import-aegis');
  if (btnImportAegis) btnImportAegis.addEventListener('click', handleImportAegisBackup);

  // Seletor de Tipo (Login vs Nota Segura) no Modal de Entrada v3.1
  document.querySelectorAll('.entry-type-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setEntryModalType(btn.getAttribute('data-entry-type'));
    });
  });

  // Alterar Senha Mestra v3.1
  const btnOpenCm = document.getElementById('btn-open-change-master');
  if (btnOpenCm) btnOpenCm.addEventListener('click', openChangeMasterModal);
  const btnCloseCm = document.getElementById('btn-close-change-master');
  if (btnCloseCm) btnCloseCm.addEventListener('click', closeChangeMasterModal);
  const btnCancelCm = document.getElementById('btn-cancel-change-master');
  if (btnCancelCm) btnCancelCm.addEventListener('click', closeChangeMasterModal);
  const cmForm = document.getElementById('change-master-form');
  if (cmForm) cmForm.addEventListener('submit', handleChangeMasterPassword);
  const cmNewPass = document.getElementById('cm-new-pass');
  if (cmNewPass) {
    cmNewPass.addEventListener('input', (e) => {
      updateEntropyMeter(e.target.value, 'cm-meter-fill', 'cm-meter-label', 'cm-meter-bits');
    });
  }

  // Múltiplos Cofres v3.1
  const btnVaultSwitcher = document.getElementById('btn-sidebar-vault-switcher');
  if (btnVaultSwitcher) btnVaultSwitcher.addEventListener('click', openVaultsModal);
  const btnCloseVaults = document.getElementById('btn-close-vaults-modal');
  if (btnCloseVaults) btnCloseVaults.addEventListener('click', closeVaultsModal);
  const authVaultSelect = document.getElementById('auth-vault-select');
  if (authVaultSelect) authVaultSelect.addEventListener('change', (e) => handleSelectVault(e.target.value));
  const btnAuthNewVault = document.getElementById('btn-auth-new-vault');
  if (btnAuthNewVault) btnAuthNewVault.addEventListener('click', openVaultsModal);
  const newVaultForm = document.getElementById('new-vault-form');
  if (newVaultForm) newVaultForm.addEventListener('submit', handleCreateNamedVault);
  const nvPass = document.getElementById('new-vault-pass');
  if (nvPass) {
    nvPass.addEventListener('input', (e) => {
      updateEntropyMeter(e.target.value, 'nv-meter-fill', 'nv-meter-label', 'nv-meter-bits');
    });
  }

  // Drag & Drop no dropzone CSV
  const dropzone = document.getElementById('csv-dropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        processCsvFile(e.dataTransfer.files[0]);
      }
    });
    dropzone.addEventListener('click', (e) => {
      if (e.target.tagName !== 'BUTTON') {
        handleBrowseCsv();
      }
    });
  }

  // Busca rápida (Ctrl+F foca filtro; Ctrl+K abre Paleta de Comandos)
  const searchInput = document.getElementById('input-search');
  searchInput.addEventListener('input', (e) => {
    state.filter = e.target.value.trim().toLowerCase();
    renderCards();
  });

  const btnOpenPalette = document.getElementById('btn-open-palette');
  if (btnOpenPalette) {
    btnOpenPalette.addEventListener('click', () => openCommandPalette());
  }

  // Alternância de visualização (Grade / Lista Compacta)
  document.querySelectorAll('.view-switch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-view');
      setViewMode(mode, true);
    });
  });

  // Ordenação rápida
  const sortSelect = document.getElementById('select-sort-by');
  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      setSortBy(e.target.value, true);
    });
  }

  // Botão Esvaziar Lixeira
  const btnEmptyTrash = document.getElementById('btn-empty-trash');
  if (btnEmptyTrash) {
    btnEmptyTrash.addEventListener('click', () => promptEmptyTrash());
  }

  // Botão + Adicionar Campo Customizado
  const btnAddCustomField = document.getElementById('btn-add-custom-field');
  if (btnAddCustomField) {
    btnAddCustomField.addEventListener('click', () => addCustomFieldRow('', '', false));
  }

  // Abas da Central de Configurações
  document.querySelectorAll('.settings-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      switchSettingsTab(tab.getAttribute('data-settings-tab'));
    });
  });

  // Gaveta Lateral de Inspeção (Drawer)
  const drawerBackdrop = document.getElementById('detail-drawer-backdrop');
  if (drawerBackdrop) {
    drawerBackdrop.addEventListener('click', (e) => {
      if (e.target === drawerBackdrop) closeDetailDrawer();
    });
  }
  const btnDrawerClose = document.getElementById('drawer-btn-close');
  if (btnDrawerClose) btnDrawerClose.addEventListener('click', closeDetailDrawer);
  const btnDrawerEdit = document.getElementById('drawer-btn-edit');
  if (btnDrawerEdit) {
    btnDrawerEdit.addEventListener('click', () => {
      if (state.selectedEntryId) editEntry(state.selectedEntryId);
    });
  }
  const btnDrawerDelete = document.getElementById('drawer-btn-delete');
  if (btnDrawerDelete) {
    btnDrawerDelete.addEventListener('click', () => {
      if (state.selectedEntryId) promptDelete(state.selectedEntryId);
    });
  }
  const btnDrawerAutotype = document.getElementById('drawer-btn-autotype');
  if (btnDrawerAutotype) {
    btnDrawerAutotype.addEventListener('click', (e) => {
      if (state.selectedEntryId) triggerAutoType(state.selectedEntryId, e);
    });
  }
  const btnDrawerFav = document.getElementById('drawer-btn-fav');
  if (btnDrawerFav) {
    btnDrawerFav.addEventListener('click', (e) => {
      if (state.selectedEntryId) toggleFavorite(state.selectedEntryId, e);
    });
  }

  // Paleta de Comandos (Command Palette)
  const paletteBackdrop = document.getElementById('command-palette-backdrop');
  if (paletteBackdrop) {
    paletteBackdrop.addEventListener('click', (e) => {
      if (e.target === paletteBackdrop) closeCommandPalette();
    });
  }
  const paletteInput = document.getElementById('palette-input');
  if (paletteInput) {
    paletteInput.addEventListener('input', (e) => {
      renderCommandPalette(e.target.value);
    });
    paletteInput.addEventListener('keydown', handlePaletteKeydown);
  }

  window.addEventListener('keydown', (e) => {
    const dashboardVisible = document.getElementById('dashboard-wrapper').style.display !== 'none';
    if (!dashboardVisible) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.paletteOpen) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }

    if (e.key === 'Escape') {
      if (state.paletteOpen) {
        e.preventDefault();
        closeCommandPalette();
        return;
      }
      if (state.selectedEntryId) {
        e.preventDefault();
        closeDetailDrawer();
        return;
      }
    }
  });

  // Modais de Credencial
  document.getElementById('btn-add-credential').addEventListener('click', () => openEntryModal());
  document.getElementById('btn-empty-add').addEventListener('click', () => openEntryModal());
  document.getElementById('btn-close-entry-modal').addEventListener('click', closeEntryModal);
  document.getElementById('btn-cancel-entry').addEventListener('click', closeEntryModal);
  document.getElementById('entry-form').addEventListener('submit', handleSaveEntry);

  document.getElementById('btn-toggle-entry-pass').addEventListener('click', () => {
    const input = document.getElementById('entry-password');
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('entry-password').addEventListener('input', (e) => {
    updateEntropyMeter(e.target.value, 'entry-meter-fill', 'entry-meter-label', 'entry-meter-bits');
  });

  // Gerador rápido no modal
  document.getElementById('btn-modal-quick-gen').addEventListener('click', async () => {
    const res = await callApi('generate_password', 24, true, true, true, true);
    if (res && res.password) {
      const input = document.getElementById('entry-password');
      input.value = res.password;
      input.type = 'text';
      updateEntropyMeter(res.password, 'entry-meter-fill', 'entry-meter-label', 'entry-meter-bits');
    }
  });

  // Gerador Completo
  document.getElementById('btn-close-gen-modal').addEventListener('click', closeGenModal);

  // Abas do Gerador
  const tabGenPass = document.getElementById('tab-gen-password');
  const tabGenPhrase = document.getElementById('tab-gen-passphrase');
  if (tabGenPass) tabGenPass.addEventListener('click', () => switchGeneratorMode('password'));
  if (tabGenPhrase) tabGenPhrase.addEventListener('click', () => switchGeneratorMode('passphrase'));

  document.getElementById('gen-slider').addEventListener('input', (e) => {
    document.getElementById('gen-length-val').innerText = e.target.value;
    refreshGeneratorDisplay();
  });
  ['gen-upper', 'gen-lower', 'gen-digits', 'gen-symbols'].forEach((id) => {
    document.getElementById(id).addEventListener('change', refreshGeneratorDisplay);
  });

  // Controles de Frase-Senha (Diceware)
  const passSlider = document.getElementById('passphrase-slider');
  if (passSlider) {
    passSlider.addEventListener('input', (e) => {
      document.getElementById('passphrase-words-val').innerText = e.target.value;
      refreshGeneratorDisplay();
    });
  }
  ['passphrase-separator', 'passphrase-case'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refreshGeneratorDisplay);
  });
  const passNumber = document.getElementById('passphrase-number');
  if (passNumber) passNumber.addEventListener('change', refreshGeneratorDisplay);

  document.getElementById('btn-regen').addEventListener('click', refreshGeneratorDisplay);
  document.getElementById('btn-copy-generated').addEventListener('click', copyGeneratedPassword);
  document.getElementById('btn-use-generated').addEventListener('click', () => {
    copyGeneratedPassword();
    closeGenModal();
  });

  // Exclusão
  document.getElementById('btn-cancel-delete').addEventListener('click', closeDeleteModal);
  document.getElementById('btn-confirm-delete').addEventListener('click', handleConfirmDelete);

  // Pareamento da Extensão de Navegador
  const btnConfirmPair = document.getElementById('btn-confirm-companion-pair');
  if (btnConfirmPair) btnConfirmPair.addEventListener('click', authorizeCompanionPair);
  const btnRejectPair = document.getElementById('btn-reject-companion-pair');
  if (btnRejectPair) btnRejectPair.addEventListener('click', rejectCompanionPair);

  // Fechamento de modais ao clicar no backdrop (fora da janela modal)
  ['modal-entry', 'modal-gen', 'modal-delete', 'modal-io', 'modal-settings', 'modal-companion-pair', 'modal-update', 'modal-shortcuts', 'modal-change-master', 'modal-vaults'].forEach((id) => {
    const backdrop = document.getElementById(id);
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          if (id === 'modal-update' && state.updateDownloading) return;
          backdrop.classList.remove('active');
          if (id === 'modal-delete') state.pendingDeleteId = null;
          if (id === 'modal-companion-pair') state.pendingCompanionCode = null;
        }
      });
    }
  });

  // v3.0.0 — Sidebar recolhível (Ctrl+B), Status Bar, Atalhos (?), Restore Unlock & Limpar Filtros
  const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
  if (btnToggleSidebar) {
    btnToggleSidebar.addEventListener('click', toggleSidebarCollapsed);
  }

  const btnToggleFavicons = document.getElementById('btn-toggle-favicons');
  if (btnToggleFavicons) {
    btnToggleFavicons.addEventListener('click', toggleFaviconsQuick);
  }

  const btnRestoreUnlock = document.getElementById('btn-restore-vault-unlock');
  if (btnRestoreUnlock) {
    btnRestoreUnlock.addEventListener('click', handleRestoreVaultFile);
  }

  const btnClearFilters = document.getElementById('btn-empty-clear-filters');
  if (btnClearFilters) {
    btnClearFilters.addEventListener('click', () => {
      state.filter = '';
      state.folderFilter = null;
      const searchEl = document.getElementById('input-search');
      if (searchEl) searchEl.value = '';
      setCategory('all');
    });
  }

  const ecoExt = document.getElementById('eco-status-ext');
  if (ecoExt) ecoExt.addEventListener('click', () => openSettingsModal('browser'));

  const ecoBkp = document.getElementById('eco-status-backup');
  if (ecoBkp) {
    ecoBkp.addEventListener('click', () => {
      openIoModal();
      switchIoTab('export');
    });
  }

  const btnOpenShortcuts = document.getElementById('btn-open-shortcuts');
  if (btnOpenShortcuts) {
    btnOpenShortcuts.addEventListener('click', () => {
      const m = document.getElementById('modal-shortcuts');
      if (m) m.classList.add('active');
    });
  }

  const btnCloseShortcuts = document.getElementById('btn-close-shortcuts-modal');
  if (btnCloseShortcuts) {
    btnCloseShortcuts.addEventListener('click', () => {
      const m = document.getElementById('modal-shortcuts');
      if (m) m.classList.remove('active');
    });
  }

  const btnHealthRefresh = document.getElementById('btn-health-refresh');
  if (btnHealthRefresh) {
    btnHealthRefresh.addEventListener('click', async () => {
      await updateHealthHud();
      triggerToast('Auditoria do cofre atualizada', 2);
    });
  }

  const btnHealthPrimaryFix = document.getElementById('btn-health-primary-fix');
  if (btnHealthPrimaryFix) {
    btnHealthPrimaryFix.addEventListener('click', () => {
      if (state.healthData?.fracas_count > 0) {
        filterByHealthIssue('weak');
      } else if (state.healthData?.reutilizadas_count > 0) {
        filterByHealthIssue('reused');
      } else {
        filterByHealthIssue('sem_totp');
      }
    });
  }

  const btnToastUndo = document.getElementById('toast-undo-btn');
  if (btnToastUndo) {
    btnToastUndo.addEventListener('click', () => {
      if (typeof state.toastUndoCallback === 'function') {
        const cb = state.toastUndoCallback;
        state.toastUndoCallback = null;
        btnToastUndo.style.display = 'none';
        cb();
      }
    });
  }

  // Atalhos globais v3.0 (Ctrl+B, Ctrl+L, ?, Esc para shortcuts)
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';
    const dashVisible = document.getElementById('dashboard-wrapper')?.style.display !== 'none';
    if (!dashVisible) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleSidebarCollapsed();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && !isTyping) {
      e.preventDefault();
      handleLock(false);
    } else if (e.key === '?' && !isTyping && !e.ctrlKey && !e.metaKey) {
      const m = document.getElementById('modal-shortcuts');
      if (m) m.classList.toggle('active');
    } else if (e.key === 'Escape') {
      const m = document.getElementById('modal-shortcuts');
      if (m && m.classList.contains('active')) m.classList.remove('active');
    }
  });

  // Auto-Updater (Banner, Modal e Botão nas Configurações)
  const btnBannerUpdate = document.getElementById('btn-banner-update');
  if (btnBannerUpdate) btnBannerUpdate.addEventListener('click', () => openUpdateModal());
  const bannerTrigger = document.getElementById('update-banner-trigger');
  if (bannerTrigger) bannerTrigger.addEventListener('click', () => openUpdateModal());
  const btnBannerDismiss = document.getElementById('btn-banner-dismiss');
  if (btnBannerDismiss) {
    btnBannerDismiss.addEventListener('click', () => {
      const banner = document.getElementById('update-banner');
      if (banner) banner.style.display = 'none';
    });
  }
  const btnCheckNow = document.getElementById('btn-check-updates-now');
  if (btnCheckNow) btnCheckNow.addEventListener('click', () => checkForUpdatesManual());
  const btnCloseUpdate = document.getElementById('btn-close-update-modal');
  if (btnCloseUpdate) btnCloseUpdate.addEventListener('click', closeUpdateModal);
  const btnUpdateLater = document.getElementById('btn-update-later');
  if (btnUpdateLater) btnUpdateLater.addEventListener('click', closeUpdateModal);
  const btnUpdateGithub = document.getElementById('btn-update-open-github');
  if (btnUpdateGithub) {
    btnUpdateGithub.addEventListener('click', () => {
      if (state.updateInfo?.release_url) {
        callApi('open_url', state.updateInfo.release_url);
      }
    });
  }
  const btnUpdateInstall = document.getElementById('btn-update-install');
  if (btnUpdateInstall) btnUpdateInstall.addEventListener('click', handleInstallUpdate);
}

// Autenticação
async function handleUnlock(e) {
  if (e) e.preventDefault();
  const input = document.getElementById('input-unlock-pass');
  const errorBox = document.getElementById('unlock-error');
  const noticeBox = document.getElementById('unlock-auto-notice');
  const pass = input.value;

  if (noticeBox) noticeBox.style.display = 'none';

  if (!pass) {
    showError(errorBox, 'Digite a senha mestra para desbloquear.');
    return;
  }

  errorBox.style.display = 'none';
  const res = await callApi('unlock_vault', pass);

  if (res && res.success) {
    state.entries = res.entries || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    if (res.vaults) state.vaults = res.vaults;
    syncVaultSelectors();
    input.value = '';
    showDashboard();
  } else {
    showError(errorBox, res?.error || 'Senha incorreta ou integridade violada.');
  }
}

async function handleSetup(e) {
  if (e) e.preventDefault();
  const pass = document.getElementById('input-setup-pass').value;
  const confirm = document.getElementById('input-setup-confirm').value;
  const errorBox = document.getElementById('setup-error');

  if (!pass) {
    showError(errorBox, 'A senha mestra não pode ser vazia.');
    return;
  }
  if (pass !== confirm) {
    showError(errorBox, 'As senhas digitadas não conferem.');
    return;
  }

  const res = await callApi('create_vault', pass);
  if (res && res.success) {
    state.entries = res.entries || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    if (res.vaults) state.vaults = res.vaults;
    syncVaultSelectors();
    showDashboard();
  } else {
    showError(errorBox, res?.error || 'Falha ao inicializar o cofre AegisCore.');
  }
}

async function handleLock(isAutoLock = false) {
  stopInactivityTimer();
  stopTotpTicker();
  closeDetailDrawer();
  closeCommandPalette();
  await callApi('lock_vault');
  state.entries = [];
  state.filter = '';
  state.categoryFilter = 'all';
  state.totpTokens = {};
  state.healthData = null;
  document.getElementById('dashboard-wrapper').style.display = 'none';
  document.getElementById('app-sidebar').style.display = 'none';
  document.getElementById('auth-view').style.display = 'flex';
  const panelUnlockWrap = document.getElementById('panel-unlock-wrap');
  if (panelUnlockWrap) panelUnlockWrap.style.display = 'flex';
  document.getElementById('panel-unlock').style.display = 'block';
  document.getElementById('panel-setup').style.display = 'none';
  document.getElementById('input-unlock-pass').value = '';
  document.getElementById('unlock-error').style.display = 'none';

  const noticeBox = document.getElementById('unlock-auto-notice');
  if (noticeBox) {
    if (isAutoLock) {
      const minutes = Number(state.settings?.auto_lock_minutes ?? 5);
      const minText = minutes === 1 ? '1 minuto' : `${minutes} minutos`;
      const textEl = document.getElementById('unlock-auto-notice-text');
      if (textEl) {
        textEl.textContent = `Cofre bloqueado automaticamente após ${minText} de inatividade.`;
      }
      noticeBox.style.display = 'flex';
    } else {
      noticeBox.style.display = 'none';
    }
  }

  document.getElementById('input-unlock-pass').focus();
}

// Expõe para sincronização pelo Tray Manager
window.handleLock = handleLock;

function showDashboard() {
  document.getElementById('auth-view').style.display = 'none';
  document.getElementById('app-sidebar').style.display = 'flex';
  document.getElementById('dashboard-wrapper').style.display = 'flex';
  const noticeBox = document.getElementById('unlock-auto-notice');
  if (noticeBox) noticeBox.style.display = 'none';
  setViewMode(state.settings?.view_mode || 'list', false);
  setSortBy(state.settings?.sort_by || 'manual', false);
  syncFaviconsToggleButton();
  switchView('credentials');
  renderCards();
  updateHealthHud();
  startTotpTicker();
  resetInactivityTimer();
  if (state.settings?.auto_check_updates !== false) {
    checkForUpdatesSilent();
  }
}

function showError(element, msg) {
  element.innerText = msg;
  element.style.display = 'block';
}

// Monta o conteúdo do badge com o favicon oficial do site (quando habilitado) + fallback para monograma
function buildServiceBadgeInner(entry, initials) {
  const logoUrl = getServiceLogoUrl(entry);
  return `${logoUrl ? `<img class="service-logo" src="${logoUrl}" alt="${escapeAttr(entry.servico)}" loading="lazy" onload="this.parentElement && this.parentElement.classList.add('has-logo')" onerror="this.remove()" />` : ''}<span class="service-initials">${initials}</span>`;
}

// Descoberta Inteligente de Logo por URL ou Serviço (respeita Modo 100% Offline)
function getServiceLogoUrl(entryOrServico) {
  if (!state.settings?.fetch_favicons) return '';

  const isObj = entryOrServico && typeof entryOrServico === 'object';
  const rawUrl = isObj ? (entryOrServico.url || '') : '';
  const servico = isObj ? (entryOrServico.servico || '') : String(entryOrServico || '');

  // 1. Prioriza o domínio real da URL cadastrada na credencial
  const urlDomain = extractCleanDomain(rawUrl);
  if (urlDomain && urlDomain.includes('.')) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(urlDomain)}&sz=128`;
  }

  if (!servico) return '';
  const clean = servico.toLowerCase().trim();

  const map = {
    gmail: 'mail.google.com',
    google: 'google.com',
    hackerone: 'hackerone.com',
    github: 'github.com',
    gitlab: 'gitlab.com',
    bitbucket: 'bitbucket.org',
    discord: 'discord.com',
    slack: 'slack.com',
    telegram: 'telegram.org',
    whatsapp: 'whatsapp.com',
    microsoft: 'microsoft.com',
    outlook: 'outlook.com',
    hotmail: 'outlook.com',
    office: 'office.com',
    azure: 'azure.microsoft.com',
    aws: 'aws.amazon.com',
    amazon: 'amazon.com',
    netflix: 'netflix.com',
    spotify: 'spotify.com',
    steam: 'steampowered.com',
    epic: 'epicgames.com',
    twitter: 'x.com',
    x: 'x.com',
    instagram: 'instagram.com',
    facebook: 'facebook.com',
    linkedin: 'linkedin.com',
    reddit: 'reddit.com',
    chatgpt: 'openai.com',
    openai: 'openai.com',
    anthropic: 'anthropic.com',
    claude: 'claude.ai',
    cloudflare: 'cloudflare.com',
    apple: 'apple.com',
    icloud: 'apple.com',
    uber: 'uber.com',
    paypal: 'paypal.com',
    twitch: 'twitch.tv',
    dropbox: 'dropbox.com',
    notion: 'notion.so',
    figma: 'figma.com',
    trello: 'trello.com',
    jira: 'atlassian.com',
    atlassian: 'atlassian.com',
    binance: 'binance.com',
    coinbase: 'coinbase.com',
    mercado: 'mercadolivre.com.br',
    mercadolivre: 'mercadolivre.com.br',
    mercadopago: 'mercadopago.com.br',
    nubank: 'nubank.com.br',
    inter: 'bancointer.com.br',
    itau: 'itau.com.br',
    bradesco: 'bradesco.com.br',
    santander: 'santander.com.br',
    caixa: 'caixa.gov.br',
    proton: 'proton.me',
    protonmail: 'proton.me',
    tuta: 'tuta.com',
    tutanota: 'tuta.com',
    docker: 'docker.com',
    digitalocean: 'digitalocean.com',
    heroku: 'heroku.com',
    vercel: 'vercel.com',
    render: 'render.com',
    tryhackme: 'tryhackme.com',
    hackthebox: 'hackthebox.com',
    shodan: 'shodan.io',
    virustotal: 'virustotal.com',
    crowdstrike: 'crowdstrike.com',
    bugcrowd: 'bugcrowd.com',
    intigriti: 'intigriti.com',
    cisco: 'cisco.com',
    oracle: 'oracle.com',
    adobe: 'adobe.com',
    canva: 'canva.com',
    pinterest: 'pinterest.com',
    tiktok: 'tiktok.com',
    youtube: 'youtube.com'
  };

  for (const [key, domain] of Object.entries(map)) {
    if (clean.includes(key)) {
      return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
    }
  }

  const urlMatch = clean.match(/(?:https?:\/\/)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (urlMatch) {
    return `https://www.google.com/s2/favicons?domain=${urlMatch[1]}&sz=128`;
  }

  const single = clean.replace(/[^a-z0-9]/g, '');
  if (single.length >= 3) {
    return `https://www.google.com/s2/favicons?domain=${single}.com&sz=128`;
  }

  return '';
}

// Descoberta Inteligente de URL de Acesso por Serviço
function getServiceUrl(entry) {
  if (entry.url && entry.url.trim()) {
    let u = entry.url.trim();
    if (!u.startsWith('http://') && !u.startsWith('https://')) {
      u = 'https://' + u;
    }
    return u;
  }

  const clean = (entry.servico || '').toLowerCase().trim();
  if (!clean) return '';

  const urlMap = {
    gmail: 'https://mail.google.com',
    google: 'https://accounts.google.com',
    hackerone: 'https://hackerone.com',
    github: 'https://github.com/login',
    gitlab: 'https://gitlab.com/users/sign_in',
    bitbucket: 'https://bitbucket.org',
    discord: 'https://discord.com/login',
    slack: 'https://slack.com/signin',
    telegram: 'https://web.telegram.org',
    whatsapp: 'https://web.whatsapp.com',
    microsoft: 'https://login.live.com',
    outlook: 'https://outlook.live.com',
    hotmail: 'https://outlook.live.com',
    office: 'https://office.com',
    azure: 'https://portal.azure.com',
    aws: 'https://aws.amazon.com/console/',
    amazon: 'https://amazon.com.br',
    netflix: 'https://netflix.com/login',
    spotify: 'https://open.spotify.com',
    steam: 'https://store.steampowered.com/login/',
    epic: 'https://store.epicgames.com',
    twitter: 'https://x.com',
    x: 'https://x.com',
    instagram: 'https://instagram.com',
    facebook: 'https://facebook.com',
    linkedin: 'https://linkedin.com/login',
    reddit: 'https://reddit.com/login',
    chatgpt: 'https://chatgpt.com',
    openai: 'https://platform.openai.com',
    anthropic: 'https://claude.ai',
    claude: 'https://claude.ai',
    cloudflare: 'https://dash.cloudflare.com',
    apple: 'https://appleid.apple.com',
    icloud: 'https://icloud.com',
    uber: 'https://uber.com',
    paypal: 'https://paypal.com/signin',
    twitch: 'https://twitch.tv/login',
    dropbox: 'https://dropbox.com/login',
    notion: 'https://notion.so/login',
    figma: 'https://figma.com/login',
    trello: 'https://trello.com/login',
    jira: 'https://id.atlassian.com/login',
    binance: 'https://binance.com',
    coinbase: 'https://coinbase.com',
    mercadolivre: 'https://mercadolivre.com.br',
    mercado: 'https://mercadolivre.com.br',
    mercadopago: 'https://mercadopago.com.br',
    nubank: 'https://nubank.com.br',
    inter: 'https://bancointer.com.br',
    itau: 'https://itau.com.br',
    bradesco: 'https://banco.bradesco',
    santander: 'https://santander.com.br',
    caixa: 'https://caixa.gov.br',
    proton: 'https://account.proton.me',
    protonmail: 'https://account.proton.me',
    tuta: 'https://app.tuta.com',
    tutanota: 'https://app.tuta.com',
    docker: 'https://hub.docker.com',
    digitalocean: 'https://cloud.digitalocean.com/login',
    heroku: 'https://dashboard.heroku.com',
    vercel: 'https://vercel.com/login',
    render: 'https://dashboard.render.com',
    tryhackme: 'https://tryhackme.com/login',
    hackthebox: 'https://app.hackthebox.com/login',
    shodan: 'https://account.shodan.io/login',
    virustotal: 'https://virustotal.com/gui/sign-in',
    crowdstrike: 'https://falcon.crowdstrike.com',
    bugcrowd: 'https://identity.bugcrowd.com/login',
    intigriti: 'https://app.intigriti.com/login',
    canva: 'https://canva.com/login',
    tiktok: 'https://tiktok.com',
    youtube: 'https://youtube.com'
  };

  for (const [key, url] of Object.entries(urlMap)) {
    if (clean.includes(key)) {
      return url;
    }
  }

  const urlMatch = clean.match(/(?:https?:\/\/)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (urlMatch) {
    return 'https://' + urlMatch[1];
  }

  const single = clean.replace(/[^a-z0-9]/g, '');
  if (single.length >= 3) {
    return `https://${single}.com`;
  }

  return '';
}

// Helpers Desert Gold 2.0: Monograma Determinístico, Força Local & Anel TOTP SVG
function getServiceMonogramStyle(servico) {
  const palettes = [
    'linear-gradient(135deg, #2b2113, #19130a)',
    'linear-gradient(135deg, #2a1e16, #18110c)',
    'linear-gradient(135deg, #212419, #13150e)',
    'linear-gradient(135deg, #1b2426, #101618)',
    'linear-gradient(135deg, #291e24, #171014)',
    'linear-gradient(135deg, #262214, #16140b)',
  ];
  const str = String(servico || 'AC');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return palettes[hash % palettes.length];
}

function estimatePasswordStrength(pwd, entryId = null) {
  if (!pwd) {
    return { bits: 0, label: 'Vazia', cls: 'weak', color: '#64748b', percent: 0 };
  }
  let pool = 0;
  if (/[a-z]/.test(pwd)) pool += 26;
  if (/[A-Z]/.test(pwd)) pool += 26;
  if (/[0-9]/.test(pwd)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pwd)) pool += 32;
  if (pool === 0) pool = 1;
  const bits = Math.round(pwd.length * Math.log2(pool) * 10) / 10;

  if (entryId && state.healthData?.reutilizadas_ids?.includes(entryId)) {
    return { bits, label: 'Reutilizada', cls: 'reused', color: '#f97316', percent: Math.min(100, Math.max(25, bits)) };
  }
  if (bits < 40) return { bits, label: 'Vulnerável', cls: 'weak', color: '#ef4444', percent: 25 };
  if (bits < 60) return { bits, label: 'Moderada', cls: 'moderate', color: '#f59e0b', percent: 50 };
  if (bits < 80) return { bits, label: 'Forte', cls: 'strong', color: '#22c55e', percent: 75 };
  return { bits, label: 'Impenetrável', cls: 'impenetrable', color: '#06b6d4', percent: 100 };
}

const TOTP_RING_CIRCUMFERENCE = 56.55; // 2 * PI * 9

function buildTotpRingHtml(remaining) {
  const safeRem = Math.max(0, Math.min(30, Number(remaining) || 0));
  const offset = TOTP_RING_CIRCUMFERENCE * (1 - safeRem / 30);
  const expiringClass = safeRem <= 5 ? 'expiring' : '';
  return `
    <span class="totp-ring-wrap ${expiringClass}" title="Renova em ${safeRem}s">
      <svg class="totp-ring" viewBox="0 0 24 24">
        <circle class="totp-ring-bg" cx="12" cy="12" r="9"></circle>
        <circle class="totp-ring-fg" cx="12" cy="12" r="9"
          stroke-dasharray="${TOTP_RING_CIRCUMFERENCE}"
          stroke-dashoffset="${offset.toFixed(2)}"></circle>
      </svg>
      <span class="totp-ring-num">${safeRem}</span>
    </span>
  `;
}

function setViewMode(mode, persist = false) {
  const normalized = mode === 'list' ? 'list' : 'grid';
  state.viewMode = normalized;
  state.settings.view_mode = normalized;

  const container = document.getElementById('cards-container');
  if (container) {
    container.classList.toggle('view-list', normalized === 'list');
  }

  document.querySelectorAll('.view-switch-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === normalized);
  });

  if (persist) {
    callApi('update_settings', { view_mode: normalized }).catch(() => {});
  }
  renderCards();
}

function setSortBy(mode, persist = false) {
  const valid = ['manual', 'name_asc', 'name_desc', 'recent', 'favorites'];
  const normalized = valid.includes(mode) ? mode : 'manual';
  state.sortBy = normalized;
  state.settings.sort_by = normalized;
  const sel = document.getElementById('select-sort-by');
  if (sel) sel.value = normalized;
  if (persist) {
    callApi('update_settings', { sort_by: normalized }).catch(() => {});
  }
  renderCards();
}

function parseBrDate(dateStr) {
  if (!dateStr) return 0;
  const m = String(dateStr).match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (!m) return 0;
  return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0)).getTime();
}

function sortEntries(list) {
  const arr = [...list];
  if (state.sortBy === 'name_asc') {
    arr.sort((a, b) => (a.servico || '').localeCompare(b.servico || '', 'pt-BR', { sensitivity: 'base' }));
  } else if (state.sortBy === 'name_desc') {
    arr.sort((a, b) => (b.servico || '').localeCompare(a.servico || '', 'pt-BR', { sensitivity: 'base' }));
  } else if (state.sortBy === 'recent') {
    arr.sort((a, b) => parseBrDate(b.atualizado_em || b.criado_em) - parseBrDate(a.atualizado_em || a.criado_em));
  } else if (state.sortBy === 'favorites') {
    arr.sort((a, b) => Number(Boolean(b.favorito)) - Number(Boolean(a.favorito)));
  }
  return arr;
}

function renderSidebarFolders(activeEntries) {
  const listEl = document.getElementById('sidebar-folders-list');
  if (!listEl) return;

  const counts = {};
  activeEntries.forEach((item) => {
    const cat = (item.categoria || 'Geral').trim() || 'Geral';
    counts[cat] = (counts[cat] || 0) + 1;
  });

  const folders = Object.keys(counts).sort((a, b) => {
    if (a === 'Geral') return -1;
    if (b === 'Geral') return 1;
    return a.localeCompare(b, 'pt-BR', { sensitivity: 'base' });
  });

  if (folders.length === 0) {
    listEl.innerHTML = '<div style="font-size: 11px; color: var(--text-muted); padding: 4px 10px;">Nenhuma pasta ainda</div>';
    return;
  }

  listEl.innerHTML = folders
    .map((folder) => {
      const isActive = state.folderFilter === folder ? 'active' : '';
      return `
        <div class="nav-item ${isActive}" data-folder="${escapeAttr(folder)}">
          <div class="nav-item-left" style="min-width: 0;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink: 0;">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
            <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(folder)}</span>
          </div>
          <span class="nav-badge">${counts[folder]}</span>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.nav-item[data-folder]').forEach((el) => {
    el.addEventListener('click', () => {
      setFolderFilter(el.getAttribute('data-folder'));
    });
  });
}

// Renderização dos Cards / Lista AegisCore
function renderCards() {
  const container = document.getElementById('cards-container');
  const emptyState = document.getElementById('empty-state');
  const counterEl = document.getElementById('results-counter');
  const trashBanner = document.getElementById('trash-banner');
  container.innerHTML = '';
  container.classList.toggle('view-list', state.viewMode === 'list');

  const activeEntries = state.entries.filter((item) => !item.deleted_at);
  const trashEntries = state.entries.filter((item) => Boolean(item.deleted_at));
  const isTrashView = state.categoryFilter === 'trash';

  if (trashBanner) {
    trashBanner.style.display = isTrashView ? 'flex' : 'none';
  }

  const baseList = isTrashView ? trashEntries : activeEntries;

  const filteredRaw = baseList.filter((item) => {
    if (state.filter) {
      const q = state.filter;
      const tagsStr = Array.isArray(item.tags) ? item.tags.join(' ').toLowerCase() : '';
      const fieldsStr = Array.isArray(item.custom_fields)
        ? item.custom_fields.map((cf) => `${cf.label || ''} ${cf.sensitive ? '' : cf.value || ''}`).join(' ').toLowerCase()
        : '';
      const match =
        item.servico.toLowerCase().includes(q) ||
        (item.usuario && item.usuario.toLowerCase().includes(q)) ||
        (item.url && item.url.toLowerCase().includes(q)) ||
        (item.notas && item.notas.toLowerCase().includes(q)) ||
        (item.categoria && item.categoria.toLowerCase().includes(q)) ||
        tagsStr.includes(q) ||
        fieldsStr.includes(q);
      if (!match) return false;
    }

    if (isTrashView) return true;

    if (state.folderFilter) {
      const cat = (item.categoria || 'Geral').trim() || 'Geral';
      return cat === state.folderFilter;
    }

    if (state.categoryFilter === 'notes') {
      return (item.type || 'login') === 'note';
    }
    if (state.categoryFilter === 'favorites') {
      return Boolean(item.favorito);
    }
    if (state.categoryFilter === 'totp') {
      return (item.type || 'login') === 'login' && Boolean(item.totp_secret);
    }
    if (state.categoryFilter === 'sem_totp') {
      return (item.type || 'login') === 'login' && !item.totp_secret;
    }
    if (state.categoryFilter === 'weak') {
      return state.healthData?.fracas_ids?.includes(item.id);
    }
    if (state.categoryFilter === 'reused') {
      return state.healthData?.reutilizadas_ids?.includes(item.id);
    }
    if (state.categoryFilter === 'strong') {
      return state.healthData?.fortes_ids?.includes(item.id);
    }

    return true;
  });

  const filtered = sortEntries(filteredRaw);

  const totalCount = activeEntries.length;
  const notesCount = activeEntries.filter((item) => (item.type || 'login') === 'note').length;
  const favCount = activeEntries.filter((item) => Boolean(item.favorito)).length;
  const totpCount = activeEntries.filter((item) => (item.type || 'login') === 'login' && Boolean(item.totp_secret)).length;
  const trashCount = trashEntries.length;

  const totalBadge = document.getElementById('nav-count-total');
  if (totalBadge) totalBadge.innerText = totalCount;
  const notesBadge = document.getElementById('nav-count-notes');
  if (notesBadge) notesBadge.innerText = notesCount;
  const favBadge = document.getElementById('nav-count-fav');
  if (favBadge) favBadge.innerText = favCount;
  const totpBadge = document.getElementById('nav-count-totp');
  if (totpBadge) totpBadge.innerText = totpCount;
  const trashBadge = document.getElementById('nav-count-trash');
  if (trashBadge) trashBadge.innerText = trashCount;

  // Atualiza contadores das pílulas de auditoria (v3.0)
  const pillAll = document.getElementById('pill-count-all');
  if (pillAll) pillAll.innerText = totalCount;
  const pillWeak = document.getElementById('pill-count-weak');
  if (pillWeak) pillWeak.innerText = state.healthData?.fracas_count ?? 0;
  const pillReused = document.getElementById('pill-count-reused');
  if (pillReused) pillReused.innerText = state.healthData?.reutilizadas_count ?? 0;
  const pillSemTotp = document.getElementById('pill-count-sem-totp');
  if (pillSemTotp) pillSemTotp.innerText = activeEntries.filter((i) => (i.type || 'login') === 'login' && !i.totp_secret).length;

  renderSidebarFolders(activeEntries);

  const listHeader = document.getElementById('list-table-header');
  if (listHeader) {
    listHeader.style.display = state.viewMode === 'list' && filtered.length > 0 ? 'grid' : 'none';
  }

  if (counterEl) {
    if (isTrashView) {
      counterEl.innerText = `${filtered.length} na lixeira`;
    } else if (filtered.length === totalCount) {
      counterEl.innerText = `${totalCount} ${totalCount === 1 ? 'credencial' : 'credenciais'}`;
    } else {
      counterEl.innerText = `${filtered.length} de ${totalCount} credenciais`;
    }
  }

  if (filtered.length === 0) {
    const emptyTitle = document.getElementById('empty-state-title');
    const emptyDesc = document.getElementById('empty-state-desc');
    const btnClear = document.getElementById('btn-empty-clear-filters');
    const btnAddEmpty = document.getElementById('btn-empty-add');
    const hasFilterActive = Boolean(state.filter || state.folderFilter || state.categoryFilter !== 'all');

    if (isTrashView) {
      if (emptyTitle) emptyTitle.innerText = 'A Lixeira está vazia';
      if (emptyDesc) emptyDesc.innerText = 'Credenciais movidas para a Lixeira aparecem aqui e podem ser restauradas quando você precisar.';
      if (btnClear) btnClear.style.display = 'none';
      if (btnAddEmpty) btnAddEmpty.style.display = 'none';
    } else if (hasFilterActive && totalCount > 0) {
      if (emptyTitle) emptyTitle.innerText = 'Nenhuma credencial corresponde aos filtros';
      if (emptyDesc) emptyDesc.innerText = 'Tente ajustar sua busca ou limpe os filtros ativos para visualizar todo o cofre.';
      if (btnClear) btnClear.style.display = 'inline-flex';
      if (btnAddEmpty) btnAddEmpty.style.display = 'none';
    } else {
      if (emptyTitle) emptyTitle.innerText = 'Nenhuma credencial encontrada';
      if (emptyDesc) emptyDesc.innerText = 'Adicione sua primeira credencial ao AegisCore para mantê-la protegida localmente.';
      if (btnClear) btnClear.style.display = 'none';
      if (btnAddEmpty) btnAddEmpty.style.display = 'inline-flex';
    }

    emptyState.style.display = 'flex';
    return;
  }
  emptyState.style.display = 'none';

  const remainingNow = 30 - (Math.floor(Date.now() / 1000) % 30);

  filtered.forEach((entry) => {
    const isList = state.viewMode === 'list';
    const card = document.createElement('div');
    card.className = isList ? 'credential-row' : 'credential-card';
    if (state.selectedEntryId === entry.id) {
      card.classList.add('selected');
    }
    card.setAttribute('draggable', state.sortBy === 'manual' && !isTrashView ? 'true' : 'false');
    card.dataset.id = entry.id;

    const isNote = (entry.type || 'login') === 'note';
    const initials = (entry.servico || 'AC')
      .split(' ')
      .map((s) => s[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

    const noteBadgeSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
    const badgeInnerHtml = isNote ? noteBadgeSvg : buildServiceBadgeInner(entry, initials);
    const monogramBg = getServiceMonogramStyle(entry.servico);
    const siteUrl = isNote ? '' : getServiceUrl(entry);
    const cleanDomain = isNote ? '' : extractCleanDomain(entry.url || siteUrl);
    const isFav = Boolean(entry.favorito);
    const strength = isNote ? { cls: 'strong', bits: 0, label: '' } : estimatePasswordStrength(entry.senha, entry.id);
    const isAlertStrength = !isNote && (strength.cls === 'weak' || strength.cls === 'moderate');
    const totpCodeRaw = !isNote ? (state.totpTokens[entry.id]?.code || '') : '';
    const totpFormatted = totpCodeRaw
      ? (totpCodeRaw.length === 6 ? `${totpCodeRaw.slice(0, 3)} ${totpCodeRaw.slice(3)}` : totpCodeRaw)
      : '--- ---';
    const categoria = (entry.categoria || 'Geral').trim() || 'Geral';
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const subtitleText = isTrashView
      ? `Excluído em ${entry.deleted_at}`
      : (isNote ? `Nota Segura • ${categoria}` : (cleanDomain || categoria));
    const showTagsRow = tags.length > 0;
    const tagsRowHtml = showTagsRow
      ? `<div class="card-tags-row">
          ${tags.slice(0, 3).map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}
        </div>`
      : '';

    if (isList) {
      card.innerHTML = `
        <div class="row-col-service">
          <div class="service-badge ${isNote ? 'is-note' : ''}" style="background: ${monogramBg};">
            ${badgeInnerHtml}
          </div>
          <div class="service-info">
            <div class="service-name" title="${escapeHtml(entry.servico)}">${escapeHtml(entry.servico)}</div>
            <div class="service-sub">${escapeHtml(subtitleText)}</div>
          </div>
        </div>

        <div class="row-col-user" title="${escapeHtml(isNote ? 'Nota Segura protegida' : (entry.usuario || ''))}">
          ${isNote ? '<span style="color: var(--text-muted); font-style: italic;">Conteúdo protegido</span>' : escapeHtml(entry.usuario || 'Não informado')}
        </div>

        <div class="row-col-meta">
          <span class="folder-chip">${escapeHtml(categoria)}</span>
          ${isNote ? '<span class="note-type-pill">Nota Segura</span>' : ''}
          ${
            isAlertStrength
              ? `<span class="strength-pill ${strength.cls}" title="Entropia estimada: ${strength.bits} bits">
                  <span class="strength-dot"></span>${strength.label}
                </span>`
              : ''
          }
          ${
            !isTrashView && !isNote && entry.totp_secret
              ? `<button type="button" class="row-totp-chip" title="Copiar código 2FA" onclick="copyTotp('${entry.id}', event)">
                  ${buildTotpRingHtml(remainingNow)}
                  <span id="totp-val-${entry.id}">${totpFormatted}</span>
                </button>`
              : ''
          }
        </div>

        <div class="row-col-actions">
          ${
            isTrashView
              ? `<button type="button" class="btn-copy-primary" onclick="restoreEntry('${entry.id}', event)">Restaurar</button>
                 <button type="button" class="btn-danger-ghost" title="Excluir permanentemente" onclick="promptDelete('${entry.id}', null, event)">
                   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                 </button>`
              : `${
                  isNote
                    ? `<button type="button" class="btn-copy-primary" onclick="copyNoteContent('${entry.id}', event)">Copiar Nota</button>`
                    : `<button type="button" class="btn-copy-primary" onclick="copyPassword('${entry.id}', event)">Copiar</button>
                       <button type="button" class="btn-icon-btn" title="Auto-Type (Ctrl+Alt+V)" onclick="triggerAutoType('${entry.id}', event)">
                         <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2" ry="2"/><line x1="6" y1="8" x2="6" y2="8"/><line x1="10" y1="8" x2="10" y2="8"/><line x1="14" y1="8" x2="14" y2="8"/><line x1="18" y1="8" x2="18" y2="8"/><line x1="7" y1="16" x2="17" y2="16"/></svg>
                       </button>`
                }
                 <button type="button" class="btn-star ${isFav ? 'active' : ''}" title="${isFav ? 'Remover dos favoritos' : 'Favoritar'}" onclick="toggleFavorite('${entry.id}', event)">
                   <svg width="14" height="14" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                     <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                   </svg>
                 </button>`
          }
        </div>
      `;
    } else {
      card.innerHTML = `
        <div>
          <div class="card-header">
            <div class="card-service">
              <div class="service-badge ${isNote ? 'is-note' : ''}" style="background: ${monogramBg};">
                ${badgeInnerHtml}
              </div>
              <div class="service-info">
                <div class="service-name" title="${escapeHtml(entry.servico)}">${escapeHtml(entry.servico)}</div>
                <div class="service-sub">${escapeHtml(subtitleText)}</div>
              </div>
            </div>
            <div class="card-header-actions">
              ${isNote ? '<span class="note-type-pill">Nota</span>' : ''}
              ${
                isAlertStrength
                  ? `<span class="strength-pill ${strength.cls}" title="Entropia estimada: ${strength.bits} bits">
                      <span class="strength-dot"></span>${strength.label}
                    </span>`
                  : ''
              }
              ${
                !isTrashView && !isNote && entry.notas
                  ? `<span class="card-note-indicator" title="Contém nota protegida — clique para ver no Inspector">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                      Nota
                    </span>`
                  : ''
              }
              ${
                !isTrashView
                  ? `<button type="button" class="btn-star ${isFav ? 'active' : ''}" title="${isFav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}" onclick="toggleFavorite('${entry.id}', event)">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                      </svg>
                    </button>`
                  : ''
              }
            </div>
          </div>

          ${tagsRowHtml}

          <div class="card-data-section">
            <div class="card-data-row">
              ${
                isNote
                  ? `<svg class="data-row-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                     <span class="data-row-text" style="color: var(--text-muted); font-style: italic;">Conteúdo protegido • clique para revelar</span>`
                  : `<svg class="data-row-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                     <span class="data-row-text">${escapeHtml(entry.usuario || 'Não informado')}</span>`
              }
            </div>
          </div>

          ${
            !isTrashView && !isNote && entry.totp_secret
              ? `<div class="card-totp-box">
                  <div class="totp-left">
                    <span class="totp-badge-icon">2FA</span>
                    <span class="totp-token mono" id="totp-val-${entry.id}">${totpFormatted}</span>
                    ${buildTotpRingHtml(remainingNow)}
                  </div>
                  <button type="button" class="btn-totp-copy" title="Copiar código 2FA de 6 dígitos" onclick="copyTotp('${entry.id}', event)">
                    Copiar 2FA
                  </button>
                </div>`
              : ''
          }
        </div>

        <div class="card-action-bar">
          ${
            isTrashView
              ? `<div class="card-action-btns-left">
                  <button class="btn-copy-primary" onclick="restoreEntry('${entry.id}', event)">Restaurar</button>
                </div>
                <div class="card-action-btns-right">
                  <button class="btn-danger-ghost" title="Excluir permanentemente" onclick="promptDelete('${entry.id}', null, event)">
                    Excluir permanentemente
                  </button>
                </div>`
              : `<div class="card-action-btns-left">
                  ${
                    isNote
                      ? `<button class="btn-copy-primary" onclick="copyNoteContent('${entry.id}', event)">
                          Copiar Nota
                        </button>`
                      : `<button class="btn-copy-primary" onclick="copyPassword('${entry.id}', event)">
                          Copiar Senha
                        </button>
                        <button class="btn-secondary" onclick="copyUser('${entry.id}', event)">
                          Usuário
                        </button>`
                  }
                </div>

                <div class="card-action-btns-right card-secondary-reveal">
                  ${
                    !isNote && siteUrl
                      ? `<button type="button" class="btn-icon-btn" title="Abrir site (${escapeAttr(siteUrl)})" onclick="openServiceUrl('${entry.id}', event)">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                        </button>`
                      : ''
                  }
                  ${
                    !isNote
                      ? `<button class="btn-icon-btn" title="Auto-Type (Ctrl+Alt+V)" onclick="triggerAutoType('${entry.id}', event)">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2" ry="2"/><line x1="6" y1="8" x2="6" y2="8"/><line x1="10" y1="8" x2="10" y2="8"/><line x1="14" y1="8" x2="14" y2="8"/><line x1="18" y1="8" x2="18" y2="8"/><line x1="7" y1="16" x2="17" y2="16"/></svg>
                        </button>`
                      : ''
                  }
                  <button class="btn-icon-btn" title="Editar" onclick="editEntry('${entry.id}', event)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                  </button>
                  <button class="btn-danger-ghost" title="Mover para Lixeira" onclick="promptDelete('${entry.id}', null, event)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  </button>
                </div>`
          }
        </div>

        ${
          isAlertStrength
            ? `<div class="card-strength-bar"><div class="card-strength-fill" style="width: 100%; background: ${strength.color};"></div></div>`
            : ''
        }
      `;
    }

    // Define credencial como ativa e abre Gaveta de Inspeção ao clicar fora dos botões
    card.addEventListener('click', (e) => {
      callApi('set_active_entry', entry.id);
      if (e.target.closest('button, a, input')) return;
      openDetailDrawer(entry.id);
    });

    // Listeners de Drag and Drop
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('button, input, textarea, a')) {
        e.preventDefault();
        return;
      }
      state.draggedId = entry.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', entry.id);
    });

    card.addEventListener('dragend', () => {
      state.draggedId = null;
      card.classList.remove('dragging');
      document.querySelectorAll('.credential-card, .credential-row').forEach((c) => c.classList.remove('drag-over'));
    });

    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!state.draggedId || state.draggedId === entry.id) return;
      e.dataTransfer.dropEffect = 'move';
      card.classList.add('drag-over');
    });

    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) {
        card.classList.remove('drag-over');
      }
    });

    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const targetId = entry.id;
      const sourceId = state.draggedId;
      if (!sourceId || sourceId === targetId) return;

      const fromIndex = state.entries.findIndex((i) => i.id === sourceId);
      const toIndex = state.entries.findIndex((i) => i.id === targetId);

      if (fromIndex !== -1 && toIndex !== -1 && fromIndex !== toIndex) {
        const [movedItem] = state.entries.splice(fromIndex, 1);
        state.entries.splice(toIndex, 0, movedItem);
        renderCards();

        const orderedIds = state.entries.map((i) => i.id);
        const res = await callApi('reorder_entries', orderedIds);
        if (res && res.success) {
          state.entries = res.entries;
          triggerToast('Ordem das credenciais salva', 2);
        }
      }
    });

    container.appendChild(card);
  });
}

// Ações do Usuário
window.toggleCardPassword = function (id, rawPassword, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const el = document.getElementById(`pass-val-${id}`);
  if (!el) return;
  const entry = state.entries.find((e) => e.id === id);
  const password = entry ? entry.senha : rawPassword;
  if (!password) return;

  if (el.innerText === '••••••••••••') {
    el.innerText = password;
    el.style.color = '#ffffff';
  } else {
    el.innerText = '••••••••••••';
    el.style.color = 'var(--gold-sand)';
  }
};

window.copyUser = async function (idOrUser, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  let user = idOrUser;
  const entry = state.entries.find((e) => e.id === idOrUser);
  if (entry) user = entry.usuario;
  if (!user) return;
  await callApi('copy_to_clipboard', user, false);
  triggerToast('Usuário copiado para a área de transferência', 3);
};

window.copyPassword = async function (idOrPass, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  let pass = idOrPass;
  const entry = state.entries.find((e) => e.id === idOrPass);
  if (entry) pass = entry.senha;
  if (!pass) return;
  const res = await callApi('copy_to_clipboard', pass, true);
  const timeout = (res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15);
  triggerToast('Senha copiada com segurança • Limpeza em', timeout);
};

window.copyNoteContent = async function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const entry = state.entries.find((e) => e.id === id);
  const content = entry ? entry.notas : '';
  if (!content) return;
  const res = await callApi('copy_to_clipboard', content, true);
  const timeout = (res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15);
  triggerToast('Nota Segura copiada • Limpeza em', timeout);
};

// Auto-Type Global e Local
window.triggerAutoType = async function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  try {
    const delay = Number(state.settings?.autotype_delay_ms ?? 500);
    triggerToast(`Auto-Type: Minimizando e digitando em ${(delay / 1000).toFixed(1)}s...`, 3);
    const res = await callApi('perform_autotype', id);
    if (!res || !res.success) {
      triggerToast(res?.error || 'Erro ao acionar Auto-Type.', 3);
    }
  } catch (err) {
    console.error('Erro no Auto-Type:', err);
  }
};

window.focusSearch = function () {
  const searchInput = document.getElementById('input-search');
  if (searchInput) {
    searchInput.focus();
    searchInput.select();
  }
};

// Alternar Favorito AegisCore
window.toggleFavorite = async function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }

  // Atualização otimista na interface
  const item = state.entries.find((e) => e.id === id);
  if (item) {
    item.favorito = !item.favorito;
    renderCards();
  }

  const res = await callApi('toggle_favorite', id);
  if (res && res.success) {
    state.entries = res.entries;
    renderCards();
    if (state.selectedEntryId === id) renderDetailDrawer();
    const isFav = state.entries.find((e) => e.id === id)?.favorito;
    triggerToast(isFav ? 'Marcado como favorito' : 'Removido dos favoritos', 2);
  } else {
    // Reverte se falhou
    if (item) {
      item.favorito = !item.favorito;
      renderCards();
    }
    alert(res?.error || 'Falha ao alterar favorito.');
  }
};

// Abrir Site Externo no Navegador Padrão
window.openServiceUrl = async function (idOrUrl, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  let url = idOrUrl;
  const entry = state.entries.find((e) => e.id === idOrUrl);
  if (entry) url = getServiceUrl(entry);
  if (!url) return;
  await callApi('open_url', url);
  triggerToast('Abrindo site no navegador', 2);
};

// Toast AegisCore com Barra de Progresso Animada e Ação Desfazer (H3)
function triggerToast(msg, durationSec, undoAction = null) {
  const toast = document.getElementById('clipboard-toast');
  const msgEl = document.getElementById('toast-message');
  const timerEl = document.getElementById('toast-timer');
  const progressBar = document.getElementById('toast-progress-bar');
  const undoBtn = document.getElementById('toast-undo-btn');

  const totalMs = Math.max(1, Number(durationSec) || 3) * 1000;
  const startTime = Date.now();

  state.toastUndoCallback = typeof undoAction === 'function' ? undoAction : null;
  if (undoBtn) {
    undoBtn.style.display = state.toastUndoCallback ? 'inline-flex' : 'none';
  }

  msgEl.innerText = msg;
  timerEl.innerText = `${Math.ceil(totalMs / 1000)}s`;
  if (progressBar) {
    progressBar.style.transition = 'none';
    progressBar.style.width = '100%';
    void progressBar.offsetWidth;
    progressBar.style.transition = 'width 0.12s linear';
  }
  toast.classList.add('show');

  if (state.clipboardTimer) clearInterval(state.clipboardTimer);

  state.clipboardTimer = setInterval(() => {
    const elapsed = Date.now() - startTime;
    const remainingMs = Math.max(0, totalMs - elapsed);
    const remainingSec = Math.ceil(remainingMs / 1000);
    timerEl.innerText = `${remainingSec}s`;

    if (progressBar) {
      const pct = Math.max(0, (remainingMs / totalMs) * 100);
      progressBar.style.width = `${pct.toFixed(1)}%`;
    }

    if (remainingMs <= 0) {
      clearInterval(state.clipboardTimer);
      state.clipboardTimer = null;
      state.toastUndoCallback = null;
      if (undoBtn) undoBtn.style.display = 'none';
      toast.classList.remove('show');
    }
  }, 100);
}

function addCustomFieldRow(label = '', value = '', sensitive = false) {
  const container = document.getElementById('entry-custom-fields-list');
  if (!container) return;

  const row = document.createElement('div');
  row.className = 'custom-field-row';
  row.innerHTML = `
    <input type="text" class="input-styled cf-label" placeholder="Nome (ex: PIN, Backup 2FA)" value="${escapeAttr(label)}">
    <input type="text" class="input-styled cf-value" placeholder="Valor" value="${escapeAttr(value)}">
    <label class="custom-field-sensitive" title="Mascarar valor por padrão no painel de detalhes">
      <input type="checkbox" class="cf-sensitive" ${sensitive ? 'checked' : ''}> Oculto
    </label>
    <button type="button" class="btn-danger-ghost cf-remove" title="Remover campo" style="padding: 4px;">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
  `;
  row.querySelector('.cf-remove').addEventListener('click', () => row.remove());
  container.appendChild(row);
}

function collectCustomFields() {
  const container = document.getElementById('entry-custom-fields-list');
  if (!container) return [];
  const fields = [];
  container.querySelectorAll('.custom-field-row').forEach((row) => {
    const label = (row.querySelector('.cf-label')?.value || '').trim();
    const value = row.querySelector('.cf-value')?.value || '';
    const sensitive = Boolean(row.querySelector('.cf-sensitive')?.checked);
    if (label || value) {
      fields.push({ label: label || 'Campo', value, sensitive });
    }
  });
  return fields;
}

function setEntryModalType(type) {
  const normalized = type === 'note' ? 'note' : 'login';
  const typeInput = document.getElementById('entry-type');
  if (typeInput) typeInput.value = normalized;

  document.querySelectorAll('.entry-type-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-entry-type') === normalized);
  });

  const isNote = normalized === 'note';
  const servLabel = document.getElementById('entry-service-label');
  const servInput = document.getElementById('entry-service');
  const notesLabel = document.getElementById('entry-notes-label');
  const notesInput = document.getElementById('entry-notes');
  const passInput = document.getElementById('entry-password');

  ['entry-field-username', 'entry-field-url', 'entry-field-password', 'entry-field-totp'].forEach((fid) => {
    const el = document.getElementById(fid);
    if (el) el.style.display = isNote ? 'none' : 'block';
  });

  if (servLabel) servLabel.innerText = isNote ? 'Título da Nota Segura' : 'Serviço ou plataforma';
  if (servInput) {
    servInput.placeholder = isNote
      ? 'ex: Códigos de Recuperação, Licença Windows, Wi-Fi...'
      : 'ex: Google, GitHub, Microsoft Azure, AWS...';
  }
  if (notesLabel) notesLabel.innerText = isNote ? 'Conteúdo da Nota Segura (criptografado)' : 'Notas ou observações adicionais';
  if (notesInput) {
    notesInput.rows = isNote ? 7 : 3;
    notesInput.placeholder = isNote
      ? 'Digite informações sigilosas, chaves de recuperação, documentos ou instruções...'
      : 'Anotações livres, servidores, instruções ou códigos de recuperação...';
  }
  if (passInput) {
    passInput.required = !isNote;
  }
}

// Modal Adicionar / Editar
function openEntryModal(entry = null, defaultType = null) {
  const modal = document.getElementById('modal-entry');
  const title = document.getElementById('modal-entry-title');
  const idInput = document.getElementById('entry-id');
  const servInput = document.getElementById('entry-service');
  const catInput = document.getElementById('entry-category');
  const tagsInput = document.getElementById('entry-tags');
  const userInput = document.getElementById('entry-username');
  const urlInput = document.getElementById('entry-url');
  const passInput = document.getElementById('entry-password');
  const totpInput = document.getElementById('entry-totp');
  const notesInput = document.getElementById('entry-notes');
  const cfList = document.getElementById('entry-custom-fields-list');
  const typeSwitcher = document.getElementById('entry-type-switcher');

  if (cfList) cfList.innerHTML = '';

  if (entry) {
    const itemType = (entry.type || 'login') === 'note' ? 'note' : 'login';
    if (typeSwitcher) typeSwitcher.style.display = 'none';
    setEntryModalType(itemType);
    title.innerText = itemType === 'note' ? 'Editar Nota Segura' : 'Editar credencial';
    idInput.value = entry.id;
    servInput.value = entry.servico;
    if (catInput) catInput.value = entry.categoria || 'Geral';
    if (tagsInput) tagsInput.value = Array.isArray(entry.tags) ? entry.tags.join(', ') : '';
    userInput.value = entry.usuario || '';
    urlInput.value = entry.url || '';
    passInput.value = entry.senha || '';
    passInput.type = 'password';
    if (totpInput) totpInput.value = entry.totp_secret || '';
    notesInput.value = entry.notas || '';
    if (Array.isArray(entry.custom_fields)) {
      entry.custom_fields.forEach((cf) => addCustomFieldRow(cf.label || '', cf.value || '', Boolean(cf.sensitive)));
    }
    updateEntropyMeter(entry.senha, 'entry-meter-fill', 'entry-meter-label', 'entry-meter-bits');
  } else {
    const initialType = defaultType || (state.categoryFilter === 'notes' ? 'note' : 'login');
    if (typeSwitcher) typeSwitcher.style.display = 'grid';
    setEntryModalType(initialType);
    title.innerText = initialType === 'note' ? 'Nova Nota Segura' : 'Novo item AegisCore';
    idInput.value = '';
    servInput.value = '';
    if (catInput) catInput.value = state.folderFilter || 'Geral';
    if (tagsInput) tagsInput.value = '';
    userInput.value = '';
    urlInput.value = '';
    passInput.value = '';
    passInput.type = 'password';
    if (totpInput) totpInput.value = '';
    notesInput.value = '';
    updateEntropyMeter('', 'entry-meter-fill', 'entry-meter-label', 'entry-meter-bits');
  }

  modal.classList.add('active');
  servInput.focus();
}

function closeEntryModal() {
  document.getElementById('modal-entry').classList.remove('active');
}

window.editEntry = function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const entry = state.entries.find((e) => e.id === id);
  if (entry) openEntryModal(entry);
};

async function handleSaveEntry(e) {
  if (e) e.preventDefault();
  const id = document.getElementById('entry-id').value;
  const itemType = (document.getElementById('entry-type')?.value || 'login') === 'note' ? 'note' : 'login';
  const servico = document.getElementById('entry-service').value.trim();
  const categoria = (document.getElementById('entry-category')?.value || 'Geral').trim() || 'Geral';
  const tagsRaw = (document.getElementById('entry-tags')?.value || '').trim();
  const tags = tagsRaw ? tagsRaw.split(',').map((t) => t.trim()).filter(Boolean) : [];
  const usuario = itemType === 'note' ? '' : document.getElementById('entry-username').value.trim();
  const url = itemType === 'note' ? '' : document.getElementById('entry-url').value.trim();
  const senha = itemType === 'note' ? '' : document.getElementById('entry-password').value;
  const totpInput = document.getElementById('entry-totp');
  const totp_secret = itemType === 'note' ? '' : (totpInput ? totpInput.value.trim() : '');
  const notas = document.getElementById('entry-notes').value.trim();
  const custom_fields = collectCustomFields();

  if (itemType === 'note') {
    if (!servico || !notas) {
      alert('Título e conteúdo da Nota Segura são obrigatórios.');
      return;
    }
  } else {
    if (!servico || !senha) {
      alert('Serviço e senha são obrigatórios.');
      return;
    }
  }

  const existing = id ? state.entries.find((e) => e.id === id) : null;
  const payload = {
    id: id || undefined,
    type: itemType,
    servico,
    categoria,
    tags,
    usuario,
    senha,
    url,
    notas,
    totp_secret,
    custom_fields,
    favorito: existing ? Boolean(existing.favorito) : false,
  };

  const res = await callApi('save_entry', payload);
  if (res && res.success) {
    state.entries = res.entries;
    closeEntryModal();
    renderCards();
    if (state.selectedEntryId) renderDetailDrawer();
    updateHealthHud();
    refreshTotpTokens();
    triggerToast(itemType === 'note' ? 'Nota Segura protegida no AegisCore' : 'Credencial protegida no AegisCore', 3);
  } else {
    alert(res?.error || 'Erro ao salvar item.');
  }
}

// Modal Exclusão / Lixeira
window.promptDelete = function (id, serviceName, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const entry = state.entries.find((e) => e.id === id);
  const isAlreadyTrashed = Boolean(entry?.deleted_at);
  state.pendingDeleteId = id;
  state.pendingDeleteMode = isAlreadyTrashed ? 'permanent' : 'trash';

  const name = serviceName || (entry ? entry.servico : 'esta credencial');
  const headingEl = document.getElementById('delete-modal-heading');
  const descEl = document.getElementById('delete-modal-desc');
  const confirmBtn = document.getElementById('btn-confirm-delete');

  if (isAlreadyTrashed) {
    if (headingEl) headingEl.innerText = 'Excluir permanentemente';
    if (descEl) {
      descEl.innerHTML = `Tem certeza que deseja apagar <strong style="color: var(--text-primary);">${escapeHtml(name)}</strong> de forma irreversível? Esta ação não pode ser desfeita.`;
    }
    if (confirmBtn) confirmBtn.innerText = 'Excluir para sempre';
  } else {
    if (headingEl) headingEl.innerText = 'Mover para a Lixeira';
    if (descEl) {
      descEl.innerHTML = `Deseja mover a credencial de <strong style="color: var(--text-primary);">${escapeHtml(name)}</strong> para a Lixeira? Você poderá restaurá-la quando quiser.`;
    }
    if (confirmBtn) confirmBtn.innerText = 'Mover para Lixeira';
  }

  document.getElementById('modal-delete').classList.add('active');
};

function promptEmptyTrash() {
  const trashCount = state.entries.filter((e) => Boolean(e.deleted_at)).length;
  if (trashCount === 0) {
    triggerToast('A Lixeira já está vazia', 2);
    return;
  }
  state.pendingDeleteId = null;
  state.pendingDeleteMode = 'empty_trash';

  const headingEl = document.getElementById('delete-modal-heading');
  const descEl = document.getElementById('delete-modal-desc');
  const confirmBtn = document.getElementById('btn-confirm-delete');

  if (headingEl) headingEl.innerText = 'Esvaziar Lixeira';
  if (descEl) {
    descEl.innerHTML = `Deseja apagar permanentemente <strong style="color: var(--text-primary);">${trashCount} ${trashCount === 1 ? 'credencial' : 'credenciais'}</strong> da Lixeira? Esta ação é irreversível.`;
  }
  if (confirmBtn) confirmBtn.innerText = 'Esvaziar agora';
  document.getElementById('modal-delete').classList.add('active');
}

function closeDeleteModal() {
  document.getElementById('modal-delete').classList.remove('active');
  state.pendingDeleteId = null;
  state.pendingDeleteMode = 'trash';
}

async function handleConfirmDelete() {
  if (state.pendingDeleteMode === 'empty_trash') {
    const res = await callApi('empty_trash');
    if (res && res.success) {
      state.entries = res.entries;
      closeDeleteModal();
      closeDetailDrawer();
      renderCards();
      updateHealthHud();
      triggerToast(`Lixeira esvaziada (${res.removed} itens removidos)`, 3);
    }
    return;
  }

  if (!state.pendingDeleteId) return;
  const targetId = state.pendingDeleteId;
  const apiFn = state.pendingDeleteMode === 'permanent' ? 'delete_entry' : 'trash_entry';
  const res = await callApi(apiFn, targetId);
  if (res && res.success) {
    state.entries = res.entries;
    closeDeleteModal();
    if (state.selectedEntryId === targetId) closeDetailDrawer();
    renderCards();
    updateHealthHud();
    if (state.pendingDeleteMode === 'permanent') {
      triggerToast('Credencial excluída permanentemente', 3);
    } else {
      triggerToast('Movida para a Lixeira', 6, () => restoreEntry(targetId));
    }
  }
}

window.restoreEntry = async function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const res = await callApi('restore_entry', id);
  if (res && res.success) {
    state.entries = res.entries;
    if (state.selectedEntryId === id) closeDetailDrawer();
    renderCards();
    updateHealthHud();
    refreshTotpTokens();
    triggerToast('Credencial restaurada da Lixeira', 3);
  }
};

// Gerador de Senhas e Frases-Senha
async function openGenModal() {
  document.getElementById('modal-gen').classList.add('active');
  switchGeneratorMode(state.generatorMode || 'password');
}

function closeGenModal() {
  document.getElementById('modal-gen').classList.remove('active');
}

function switchGeneratorMode(mode) {
  state.generatorMode = mode;
  const tabPass = document.getElementById('tab-gen-password');
  const tabPhrase = document.getElementById('tab-gen-passphrase');
  const panelPass = document.getElementById('gen-panel-password');
  const panelPhrase = document.getElementById('gen-panel-passphrase');
  const btnRegen = document.getElementById('btn-regen');
  const btnUse = document.getElementById('btn-use-generated');

  if (mode === 'passphrase') {
    if (tabPass) tabPass.classList.remove('active');
    if (tabPhrase) tabPhrase.classList.add('active');
    if (panelPass) panelPass.style.display = 'none';
    if (panelPhrase) panelPhrase.style.display = 'block';
    if (btnRegen) btnRegen.innerText = 'Nova frase';
    if (btnUse) btnUse.innerText = 'Copiar frase';
  } else {
    if (tabPhrase) tabPhrase.classList.remove('active');
    if (tabPass) tabPass.classList.add('active');
    if (panelPhrase) panelPhrase.style.display = 'none';
    if (panelPass) panelPass.style.display = 'block';
    if (btnRegen) btnRegen.innerText = 'Nova senha';
    if (btnUse) btnUse.innerText = 'Copiar senha';
  }
  refreshGeneratorDisplay();
}

async function refreshGeneratorDisplay() {
  if (state.generatorMode === 'passphrase') {
    const wordsCount = parseInt(document.getElementById('passphrase-slider').value, 10);
    const separator = document.getElementById('passphrase-separator').value;
    const capitalize = document.getElementById('passphrase-case').value;
    const includeNumber = document.getElementById('passphrase-number').checked;

    const res = await callApi('generate_passphrase', wordsCount, separator, capitalize, includeNumber);
    if (res && res.passphrase) {
      document.getElementById('gen-display').value = res.passphrase;
      const ent = res.entropy;
      const fill = document.getElementById('gen-meter-fill');
      const label = document.getElementById('gen-meter-label');
      const bits = document.getElementById('gen-meter-bits');
      if (fill) {
        fill.style.width = `${ent.percentual}%`;
        fill.style.background = ent.cor;
      }
      if (label) {
        label.innerText = `Força: ${ent.nivel}`;
        label.style.color = ent.cor;
      }
      if (bits) {
        bits.innerText = `${ent.bits} bits`;
      }
    }
  } else {
    const len = parseInt(document.getElementById('gen-slider').value, 10);
    const upper = document.getElementById('gen-upper').checked;
    const lower = document.getElementById('gen-lower').checked;
    const digits = document.getElementById('gen-digits').checked;
    const symbols = document.getElementById('gen-symbols').checked;

    const res = await callApi('generate_password', len, upper, lower, digits, symbols);
    if (res && res.password) {
      document.getElementById('gen-display').value = res.password;
      updateEntropyMeter(res.password, 'gen-meter-fill', 'gen-meter-label', 'gen-meter-bits');
    }
  }
}

async function copyGeneratedPassword() {
  const pass = document.getElementById('gen-display').value;
  if (!pass) return;
  const res = await callApi('copy_to_clipboard', pass, true);
  const timeout = (res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15);
  const msg = state.generatorMode === 'passphrase' ? 'Frase-senha copiada com segurança' : 'Senha gerada copiada com segurança';
  triggerToast(msg, timeout);
}

// Medidor de Entropia
async function updateEntropyMeter(pwd, fillId, labelId, bitsId) {
  const res = await callApi('calculate_entropy', pwd);
  if (!res) return;

  const fill = document.getElementById(fillId);
  const label = document.getElementById(labelId);
  const bits = document.getElementById(bitsId);

  if (fill) {
    fill.style.width = `${res.percentual}%`;
    fill.style.background = res.cor;
  }
  if (label) {
    label.innerText = `Força: ${res.nivel}`;
  }
  if (bits) {
    bits.innerText = `${res.bits} bits`;
  }
}

// Escape de strings
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/'/g, '&#39;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/* ==========================================================================
   AegisCore v1.1.0 — Funções de Autenticação 2FA / TOTP
   ========================================================================== */
function startTotpTicker() {
  if (state.totpInterval) clearInterval(state.totpInterval);
  refreshTotpTokens();

  state.totpInterval = setInterval(() => {
    const remaining = 30 - (Math.floor(Date.now() / 1000) % 30);
    const offset = TOTP_RING_CIRCUMFERENCE * (1 - remaining / 30);
    const isExpiring = remaining <= 5;

    document.querySelectorAll('.totp-countdown').forEach((el) => {
      el.innerText = `${remaining}s`;
    });

    document.querySelectorAll('.totp-ring-wrap').forEach((wrap) => {
      wrap.classList.toggle('expiring', isExpiring);
      wrap.setAttribute('title', `Renova em ${remaining}s`);
      const fg = wrap.querySelector('.totp-ring-fg');
      if (fg) fg.setAttribute('stroke-dashoffset', offset.toFixed(2));
      const num = wrap.querySelector('.totp-ring-num');
      if (num) num.innerText = String(remaining);
    });

    if (remaining === 30 || remaining === 29) {
      refreshTotpTokens();
    }
  }, 1000);
}

function stopTotpTicker() {
  if (state.totpInterval) {
    clearInterval(state.totpInterval);
    state.totpInterval = null;
  }
}

async function refreshTotpTokens() {
  const hasTotp = state.entries.some((e) => Boolean(e.totp_secret));
  if (!hasTotp) return;

  try {
    const tokens = await callApi('get_vault_totp_tokens');
    if (tokens) {
      state.totpTokens = tokens;
      for (const [id, data] of Object.entries(tokens)) {
        const formatted = data.code
          ? (data.code.length === 6 ? `${data.code.slice(0, 3)} ${data.code.slice(3)}` : data.code)
          : '--- ---';
        const el = document.getElementById(`totp-val-${id}`);
        if (el) el.innerText = formatted;
        const drawerEl = document.getElementById(`drawer-totp-val-${id}`);
        if (drawerEl) drawerEl.innerText = formatted;
      }
    }
  } catch (e) {
    console.error('Erro ao atualizar tokens TOTP:', e);
  }
}

window.copyTotp = async function (id, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const tokenData = state.totpTokens[id];
  if (tokenData && tokenData.valid && tokenData.code && tokenData.code !== 'INVÁLIDO') {
    const res = await callApi('copy_to_clipboard', tokenData.code, true);
    const timeout = (res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15);
    triggerToast('Código 2FA copiado com segurança', timeout);
    return;
  }

  // Busca sob demanda se ainda não estiver em cache
  const entry = state.entries.find((e) => e.id === id);
  if (!entry || !entry.totp_secret) return;
  const res = await callApi('get_totp_token', entry.totp_secret);
  if (res && res.valid) {
    const copyRes = await callApi('copy_to_clipboard', res.code, true);
    const timeout = (copyRes && copyRes.timeout) ? copyRes.timeout : (state.settings?.clipboard_clear_seconds || 15);
    triggerToast('Código 2FA copiado com segurança', timeout);
    refreshTotpTokens();
  } else {
    triggerToast('Chave 2FA inválida ou corrompida', 3);
  }
};

/* ==========================================================================
   AegisCore v1.1.0 — Auditoria de Saúde do Cofre (Health HUD)
   ========================================================================== */
async function updateHealthHud() {
  const badge = document.getElementById('nav-health-score');
  const scoreVal = document.getElementById('health-score-val');
  const scoreTitle = document.getElementById('health-score-title');
  const scoreDesc = document.getElementById('health-score-desc');
  const circleBg = document.getElementById('health-circle-bg');
  const actionsList = document.getElementById('health-actions-list');

  const strongRatio = document.getElementById('health-metric-strong-ratio');
  const totpRatio = document.getElementById('health-metric-totp-ratio');
  const weakRatio = document.getElementById('health-metric-weak-ratio');
  const reusedRatio = document.getElementById('health-metric-reused-ratio');

  if (!state.entries || state.entries.length === 0) {
    if (badge) {
      badge.innerText = '100%';
      badge.style.color = 'var(--accent-green)';
      badge.style.borderColor = 'rgba(34, 197, 94, 0.4)';
    }
    if (scoreVal) scoreVal.innerText = '100';
    if (scoreTitle) scoreTitle.innerText = 'Status: Sem Credenciais';
    if (scoreDesc) scoreDesc.innerText = 'Adicione suas primeiras credenciais para que o AegisCore realize a auditoria de segurança contínua.';
    if (circleBg) {
      circleBg.style.borderColor = 'var(--accent-green)';
      circleBg.style.boxShadow = '0 0 18px rgba(34, 197, 94, 0.25)';
    }
    if (strongRatio) strongRatio.innerText = '0 / 0';
    if (totpRatio) totpRatio.innerText = '0 / 0';
    if (weakRatio) weakRatio.innerText = '0 / 0';
    if (reusedRatio) reusedRatio.innerText = '0 / 0';

    if (actionsList) {
      actionsList.innerHTML = `
        <div class="health-action-row">
          <div class="health-action-icon info">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
          </div>
          <div class="health-action-content">
            <div class="health-action-title">Cofre aguardando credenciais</div>
            <div class="health-action-desc">Nenhuma conta cadastrada. Importe um arquivo CSV ou adicione sua primeira credencial manualmente.</div>
          </div>
          <button type="button" class="btn-primary btn-sm health-action-btn" onclick="openEntryModal()">Adicionar credencial</button>
        </div>
      `;
    }
    return;
  }

  try {
    const health = await callApi('get_vault_health');
    if (!health) return;
    state.healthData = health;

    const score = Number(health.score || 0);
    const semanticColor = score >= 80 ? '#22c55e' : (score >= 50 ? '#f59e0b' : '#ef4444');
    const badgeCls = score >= 80 ? 'status-good' : (score >= 50 ? 'status-warn' : 'status-danger');

    // Atualiza badge na barra lateral com cor semântica real (H1)
    if (badge) {
      badge.innerText = `${score}%`;
      badge.classList.remove('status-good', 'status-warn', 'status-danger');
      badge.classList.add(badgeCls);
      badge.style.color = '';
      badge.style.borderColor = '';
    }

    // Placar circular
    if (scoreVal) {
      scoreVal.innerText = score;
      scoreVal.style.color = semanticColor;
    }
    if (circleBg) {
      circleBg.style.borderColor = semanticColor;
      circleBg.style.boxShadow = `0 0 22px ${semanticColor}38`;
    }

    // Título de status e descrição executiva
    if (scoreTitle) {
      scoreTitle.innerText = health.status_seguranca || health.nivel_blindagem;
    }
    if (scoreDesc) {
      scoreDesc.innerText = health.resumo || 'Avaliação criptográfica com base em entropia, reuso de senhas e adoção de 2FA.';
    }

    // Botão CTA principal no Hero Card de Saúde
    const primaryFixBtn = document.getElementById('btn-health-primary-fix');
    if (primaryFixBtn) {
      if (health.fracas_count > 0) {
        primaryFixBtn.style.display = 'inline-flex';
        primaryFixBtn.innerText = `Corrigir ${health.fracas_count === 1 ? 'Vulnerável' : `${health.fracas_count} Vulneráveis`}`;
      } else if (health.reutilizadas_count > 0) {
        primaryFixBtn.style.display = 'inline-flex';
        primaryFixBtn.innerText = 'Corrigir Reutilizadas';
      } else if (health.sem_totp_count > 0) {
        primaryFixBtn.style.display = 'inline-flex';
        primaryFixBtn.innerText = 'Configurar 2FA';
      } else {
        primaryFixBtn.style.display = 'none';
      }
    }

    // Card de Entropia Média (H2 — tradução prática de bits — apenas logins ativos)
    const activeEntries = (state.entries || []).filter((e) => !e.deleted_at && (e.type || 'login') === 'login');
    const total = health.total || activeEntries.length || 0;
    const avgBitsEl = document.getElementById('health-avg-entropy-val');
    const entCaptionEl = document.getElementById('health-entropy-caption');
    const segStrong = document.getElementById('health-seg-strong');
    const segMod = document.getElementById('health-seg-mod');
    const segWeak = document.getElementById('health-seg-weak');

    if (activeEntries.length > 0) {
      let sumBits = 0;
      let strongC = 0;
      let modC = 0;
      let weakC = 0;
      activeEntries.forEach((entry) => {
        const s = estimatePasswordStrength(entry.senha, entry.id);
        sumBits += s.bits;
        if (s.cls === 'weak') weakC += 1;
        else if (s.cls === 'moderate') modC += 1;
        else strongC += 1;
      });
      const avgBits = Math.round(sumBits / activeEntries.length);
      if (avgBitsEl) avgBitsEl.innerText = avgBits;
      if (segStrong) segStrong.style.width = `${(strongC / activeEntries.length) * 100}%`;
      if (segMod) segMod.style.width = `${(modC / activeEntries.length) * 100}%`;
      if (segWeak) segWeak.style.width = `${(weakC / activeEntries.length) * 100}%`;
      if (entCaptionEl) {
        entCaptionEl.innerText =
          avgBits >= 80
            ? 'Resistência estimada: séculos contra força bruta offline.'
            : avgBits >= 60
              ? 'Resistência estimada: décadas contra ataques offline.'
              : 'Entropia média baixa — fortaleça as senhas vulneráveis.';
      }
    }

    // Métricas com denominadores claros e barras de progresso
    const pct = (n) => (total > 0 ? Math.min(100, Math.round((n / total) * 100)) : 0);
    if (strongRatio) strongRatio.innerText = `${health.fortes_count} / ${total}`;
    if (totpRatio) totpRatio.innerText = `${health.com_totp_count} / ${total}`;
    if (weakRatio) weakRatio.innerText = `${health.fracas_count} / ${total}`;
    if (reusedRatio) reusedRatio.innerText = `${health.reutilizadas_count} / ${total}`;

    const barStrong = document.getElementById('health-bar-strong');
    if (barStrong) barStrong.style.width = `${pct(health.fortes_count)}%`;
    const barTotp = document.getElementById('health-bar-totp');
    if (barTotp) barTotp.style.width = `${pct(health.com_totp_count)}%`;
    const barWeak = document.getElementById('health-bar-weak');
    if (barWeak) barWeak.style.width = `${health.fracas_count > 0 ? Math.max(10, pct(health.fracas_count)) : 0}%`;
    const barReused = document.getElementById('health-bar-reused');
    if (barReused) barReused.style.width = `${health.reutilizadas_count > 0 ? Math.max(10, pct(health.reutilizadas_count)) : 0}%`;

    // Atualiza contadores das pílulas de auditoria na barra de filtros
    const pillWeak = document.getElementById('pill-count-weak');
    if (pillWeak) pillWeak.innerText = health.fracas_count;
    const pillReused = document.getElementById('pill-count-reused');
    if (pillReused) pillReused.innerText = health.reutilizadas_count;
    const pillSemTotp = document.getElementById('pill-count-sem-totp');
    if (pillSemTotp) pillSemTotp.innerText = health.sem_totp_count;

    updateEcosystemStatusDots();

    // Ações padronizadas
    if (actionsList) {
      actionsList.innerHTML = '';
      const items = [];

      // 1. Senhas vulneráveis (< 60 bits)
      if (health.fracas_count > 0) {
        const plural = health.fracas_count > 1;
        items.push({
          iconClass: 'danger',
          iconSvg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
          title: `${health.fracas_count} ${plural ? 'senhas vulneráveis' : 'senha vulnerável'}`,
          desc: 'Entropia abaixo de 60 bits. Recomendado atualizar para ao menos 16–20 caracteres.',
          btnText: 'Ver itens',
          btnAction: "filterByHealthIssue('weak')",
          btnPrimary: true,
        });
      }

      // 2. Ausência de 2FA / TOTP
      if (health.sem_totp_count > 0) {
        const plural = health.sem_totp_count > 1;
        items.push({
          iconClass: 'info',
          iconSvg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
          title: `${health.sem_totp_count} ${plural ? 'contas sem 2FA integrado' : 'conta sem 2FA integrado'}`,
          desc: 'Nenhum token TOTP configurado no cofre para estas credenciais.',
          btnText: 'Configurar 2FA',
          btnAction: "filterByHealthIssue('sem_totp')",
          btnPrimary: true,
        });
      }

      // 3. Senhas reutilizadas
      if (health.reutilizadas_count > 0) {
        const plural = health.reutilizadas_count > 1;
        items.push({
          iconClass: 'warning',
          iconSvg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
          title: `${health.reutilizadas_count} ${plural ? 'credenciais com senhas reutilizadas' : 'credencial com senha reutilizada'}`,
          desc: 'A mesma senha é compartilhada entre contas distintas. Em caso de vazamento, serviços associados correm risco em cascata.',
          btnText: 'Ver duplicadas',
          btnAction: "filterByHealthIssue('reused')",
          btnPrimary: true,
        });
      }

      // Caso sem pendências
      if (items.length === 0) {
        items.push({
          iconClass: 'success',
          iconSvg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>',
          title: 'Nenhuma vulnerabilidade detectada',
          desc: 'Todas as credenciais utilizam senhas de alta entropia, exclusivas e possuem segundo fator (2FA) configurado.',
          btnText: 'Ver credenciais',
          btnAction: "switchView('credentials')",
          btnPrimary: false,
        });
      }

      items.forEach((it) => {
        const row = document.createElement('div');
        row.className = 'health-action-row';
        row.innerHTML = `
          <div class="health-action-icon ${it.iconClass}">
            ${it.iconSvg}
          </div>
          <div class="health-action-content">
            <div class="health-action-title">${escapeHtml(it.title)}</div>
            <div class="health-action-desc">${escapeHtml(it.desc)}</div>
          </div>
          <button type="button" class="${it.btnPrimary ? 'btn-primary' : 'btn-secondary'} btn-sm health-action-btn" onclick="${it.btnAction}">
            ${escapeHtml(it.btnText)}
          </button>
        `;
        actionsList.appendChild(row);
      });
    }
  } catch (e) {
    console.error('Erro ao obter auditoria de saúde do cofre:', e);
  }
}

/* ==========================================================================
   AegisCore v1.1.0 — Importação e Exportação CSV
   ========================================================================== */
function openIoModal() {
  document.getElementById('modal-io').classList.add('active');
  switchIoTab('import');
  updateAutoBackupUi();
  const statusBox = document.getElementById('import-status');
  if (statusBox) statusBox.style.display = 'none';
}

function updateAutoBackupUi() {
  const dir = state.settings?.auto_backup_dir || '';
  const last = state.settings?.last_auto_backup || '';
  const badge = document.getElementById('auto-backup-status-badge');
  const pathBox = document.getElementById('auto-backup-path-box');
  const lastLabel = document.getElementById('auto-backup-last-label');
  const btnRun = document.getElementById('btn-run-auto-backup-now');
  const btnClear = document.getElementById('btn-clear-auto-backup');

  if (dir) {
    if (badge) {
      badge.innerText = 'Ativo';
      badge.style.background = 'rgba(34, 197, 94, 0.15)';
      badge.style.color = '#4ade80';
    }
    if (pathBox) pathBox.innerText = dir;
    if (lastLabel) lastLabel.innerText = last ? `Último backup automático: ${last}` : 'Espelhamento ativo para próximas alterações.';
    if (btnRun) btnRun.style.display = 'inline-flex';
    if (btnClear) btnClear.style.display = 'inline-flex';
  } else {
    if (badge) {
      badge.innerText = 'Desativado';
      badge.style.background = 'rgba(196, 155, 89, 0.14)';
      badge.style.color = 'var(--gold-primary)';
    }
    if (pathBox) pathBox.innerText = 'Nenhuma pasta selecionada.';
    if (lastLabel) lastLabel.innerText = '';
    if (btnRun) btnRun.style.display = 'none';
    if (btnClear) btnClear.style.display = 'none';
  }
}

async function handleSelectAutoBackupDir() {
  const res = await callApi('select_auto_backup_dir');
  if (!res || res.cancelled) return;
  if (res.success) {
    state.settings.auto_backup_dir = res.auto_backup_dir || '';
    state.settings.last_auto_backup = res.last_auto_backup || '';
    updateAutoBackupUi();
    triggerToast(
      res.backed_up
        ? 'Backup automático ativado e cofre salvo na pasta!'
        : 'Pasta de backup automático configurada!',
      4
    );
  } else {
    triggerToast(res.error || 'Falha ao configurar pasta de backup.', 4);
  }
}

async function handleRunAutoBackupNow() {
  const res = await callApi('run_auto_backup_now');
  if (res && res.success) {
    state.settings.last_auto_backup = res.timestamp || '';
    updateAutoBackupUi();
    triggerToast('Backup criptografado atualizado na pasta!', 3);
  } else {
    triggerToast(res?.error || 'Falha ao executar backup automático.', 4);
  }
}

async function handleClearAutoBackupDir() {
  const res = await callApi('clear_auto_backup_dir');
  if (res && res.success) {
    state.settings.auto_backup_dir = '';
    updateAutoBackupUi();
    triggerToast('Backup automático desativado', 3);
  }
}

async function handleRestoreVaultFile() {
  const res = await callApi('restore_vault_from_file');
  if (!res || res.cancelled) return;
  if (res.success) {
    closeIoModal();
    await handleLock(false);
    triggerToast('Cofre restaurado! Digite sua Senha Mestra para desbloquear.', 5);
  } else {
    alert(res.error || 'Falha ao restaurar o arquivo de cofre.');
  }
}

function closeIoModal() {
  document.getElementById('modal-io').classList.remove('active');
}

function switchIoTab(tab) {
  const tabImport = document.getElementById('tab-btn-import');
  const tabExport = document.getElementById('tab-btn-export');
  const secImport = document.getElementById('io-section-import');
  const secExport = document.getElementById('io-section-export');

  if (tab === 'import') {
    tabImport.classList.add('active');
    tabExport.classList.remove('active');
    secImport.style.display = 'block';
    secExport.style.display = 'none';
  } else {
    tabImport.classList.remove('active');
    tabExport.classList.add('active');
    secImport.style.display = 'none';
    secExport.style.display = 'block';
  }
}

async function handleBrowseCsv() {
  try {
    const res = await callApi('select_and_import_csv');
    if (res) {
      if (res.cancelled) return;
      if (res.success) {
        state.entries = res.entries;
        renderCards();
        updateHealthHud();
        refreshTotpTokens();
        triggerToast(`${res.count} credenciais importadas com sucesso!`, 3);
        closeIoModal();
        return;
      } else if (res.error) {
        showImportStatus(res.error, true);
        return;
      }
    }
  } catch (e) {
    // Fallback para input HTML caso diálogo nativo falhe
  }
  document.getElementById('file-input-csv').click();
}

function handleFileInputCsv(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  processCsvFile(file);
}

function processCsvFile(file) {
  const statusBox = document.getElementById('import-status');
  if (statusBox) statusBox.style.display = 'none';

  const reader = new FileReader();
  reader.onload = async (event) => {
    const text = event.target.result;
    const res = await callApi('import_csv_data', text);
    if (res && res.success) {
      state.entries = res.entries;
      renderCards();
      updateHealthHud();
      refreshTotpTokens();
      triggerToast(`${res.count} credenciais importadas com sucesso!`, 3);
      closeIoModal();
    } else {
      showImportStatus(res?.error || 'Erro ao processar arquivo CSV.', true);
    }
  };
  reader.onerror = () => {
    showImportStatus('Falha ao ler o arquivo CSV local.', true);
  };
  reader.readAsText(file, 'utf-8');
}

function showImportStatus(msg, isError) {
  const statusBox = document.getElementById('import-status');
  if (!statusBox) return;
  statusBox.innerText = msg;
  statusBox.style.display = 'block';
  statusBox.style.color = isError ? 'var(--accent-red)' : 'var(--accent-green)';
  statusBox.style.borderColor = isError ? 'rgba(239, 68, 68, 0.4)' : 'rgba(34, 197, 94, 0.4)';
}

async function handleExportCsv() {
  try {
    const res = await callApi('export_csv_to_file');
    if (res) {
      if (res.cancelled) return;
      if (res.success) {
        triggerToast(`Backup de ${res.count} credenciais exportado com sucesso!`, 4);
        closeIoModal();
        return;
      }
    }
  } catch (e) {
    // Fallback web
  }

  // Fallback para download direto via Blob
  const res = await callApi('export_csv_data');
  if (res && res.success) {
    const blob = new Blob([res.csv_content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AegisCore-Backup-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    triggerToast(`Backup de ${res.count} credenciais exportado com sucesso!`, 4);
    closeIoModal();
  } else {
    alert(res?.error || 'Erro ao exportar CSV.');
  }
}

/* ==========================================================================
   AegisCore v1.2.0 — Configurações e Auto-Bloqueio por Inatividade
   ========================================================================== */

async function loadSettings() {
  try {
    const res = await callApi('get_settings');
    if (res) {
      state.settings = { ...state.settings, ...res };
    }
  } catch (err) {
    console.warn('Configurações não puderam ser carregadas:', err);
  }
}

function setupInactivityListeners() {
  const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'];
  events.forEach((evt) => {
    window.addEventListener(
      evt,
      () => {
        const now = Date.now();
        // Throttle de 1 segundo para não executar em cada pixel de movimento
        if (now - state.lastActivityThrottle > 1000) {
          state.lastActivityThrottle = now;
          resetInactivityTimer();
        }
      },
      { passive: true }
    );
  });
}

function resetInactivityTimer() {
  if (state.inactivityTimer) {
    clearTimeout(state.inactivityTimer);
    state.inactivityTimer = null;
  }

  const dashboard = document.getElementById('dashboard-wrapper');
  const isVaultOpen = dashboard && dashboard.style.display !== 'none';
  const minutes = Number(state.settings?.auto_lock_minutes ?? 5);

  if (isVaultOpen && minutes > 0) {
    const timeoutMs = minutes * 60 * 1000;
    state.inactivityTimer = setTimeout(() => {
      handleLock(true);
    }, timeoutMs);
  }
}

function stopInactivityTimer() {
  if (state.inactivityTimer) {
    clearTimeout(state.inactivityTimer);
    state.inactivityTimer = null;
  }
}

function switchSettingsTab(tabName) {
  const target = tabName || 'security';
  document.querySelectorAll('.settings-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-settings-tab') === target);
  });
  document.querySelectorAll('.settings-tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `settings-panel-${target}`);
  });
}

function openSettingsModal(initialTab = 'security') {
  const modal = document.getElementById('modal-settings');
  const selAutoLock = document.getElementById('setting-auto-lock');
  const selClipboard = document.getElementById('setting-clipboard-clear');
  const chkMinimizeTray = document.getElementById('setting-minimize-tray');
  const chkAutoTypeEnter = document.getElementById('setting-autotype-enter');
  const selAutoTypeDelay = document.getElementById('setting-autotype-delay');
  const chkBrowser = document.getElementById('setting-browser-integration');
  const inputPort = document.getElementById('setting-companion-port');
  const chkFavicons = document.getElementById('setting-fetch-favicons');
  const selViewMode = document.getElementById('setting-view-mode');
  const chkAutoUpdates = document.getElementById('setting-auto-check-updates');
  const updateStatusEl = document.getElementById('update-check-status');

  if (selAutoLock) {
    selAutoLock.value = String(state.settings?.auto_lock_minutes ?? 5);
  }
  if (selClipboard) {
    selClipboard.value = String(state.settings?.clipboard_clear_seconds ?? 15);
  }
  if (chkMinimizeTray) {
    chkMinimizeTray.checked = state.settings?.minimize_to_tray !== false;
  }
  if (chkAutoTypeEnter) {
    chkAutoTypeEnter.checked = state.settings?.autotype_press_enter !== false;
  }
  if (selAutoTypeDelay) {
    selAutoTypeDelay.value = String(state.settings?.autotype_delay_ms ?? 500);
  }
  if (chkBrowser) {
    chkBrowser.checked = state.settings?.browser_integration_enabled !== false;
  }
  if (inputPort) {
    inputPort.value = String(state.settings?.companion_port ?? 18291);
  }
  if (chkFavicons) {
    chkFavicons.checked = Boolean(state.settings?.fetch_favicons);
  }
  if (selViewMode) {
    selViewMode.value = state.settings?.view_mode === 'list' ? 'list' : 'grid';
  }
  if (chkAutoUpdates) {
    chkAutoUpdates.checked = state.settings?.auto_check_updates !== false;
  }
  if (updateStatusEl) {
    updateStatusEl.innerText = '';
  }

  switchSettingsTab(typeof initialTab === 'string' ? initialTab : 'security');
  loadCompanionStatus();
  if (modal) modal.classList.add('active');
}

function closeSettingsModal() {
  const modal = document.getElementById('modal-settings');
  if (modal) modal.classList.remove('active');
}

async function handleSaveSettings() {
  const selAutoLock = document.getElementById('setting-auto-lock');
  const selClipboard = document.getElementById('setting-clipboard-clear');
  const chkMinimizeTray = document.getElementById('setting-minimize-tray');
  const chkAutoTypeEnter = document.getElementById('setting-autotype-enter');
  const selAutoTypeDelay = document.getElementById('setting-autotype-delay');
  const chkBrowser = document.getElementById('setting-browser-integration');
  const inputPort = document.getElementById('setting-companion-port');
  const chkFavicons = document.getElementById('setting-fetch-favicons');
  const selViewMode = document.getElementById('setting-view-mode');
  const chkAutoUpdates = document.getElementById('setting-auto-check-updates');
  const updateStatusEl = document.getElementById('update-check-status');

  const newSettings = {
    auto_lock_minutes: parseInt(selAutoLock.value, 10),
    clipboard_clear_seconds: parseInt(selClipboard.value, 10),
    minimize_to_tray: chkMinimizeTray ? chkMinimizeTray.checked : true,
    autotype_press_enter: chkAutoTypeEnter ? chkAutoTypeEnter.checked : true,
    autotype_delay_ms: selAutoTypeDelay ? parseInt(selAutoTypeDelay.value, 10) : 500,
    browser_integration_enabled: chkBrowser ? chkBrowser.checked : true,
    companion_port: inputPort ? parseInt(inputPort.value, 10) : 18291,
    fetch_favicons: chkFavicons ? chkFavicons.checked : false,
    view_mode: selViewMode ? selViewMode.value : state.viewMode,
    auto_check_updates: chkAutoUpdates ? chkAutoUpdates.checked : true,
  };

  try {
    const res = await callApi('update_settings', newSettings);
    if (res && res.success) {
      state.settings = { ...state.settings, ...res.settings };
      setViewMode(state.settings.view_mode || 'grid', false);
      if (state.selectedEntryId) renderDetailDrawer();
      closeSettingsModal();
      resetInactivityTimer();
      triggerToast('Preferências salvas com sucesso', 3);
    } else {
      alert(res?.error || 'Erro ao atualizar preferências.');
    }
  } catch (err) {
    console.error('Erro ao salvar preferências:', err);
  }
}

/* ==========================================================================
   Integração com Navegadores (Companion Extension)
   ========================================================================== */

window.onCompanionPairRequest = function (code, clientName) {
  state.pendingCompanionCode = code;
  const clientEl = document.getElementById('companion-pair-client');
  const codeEl = document.getElementById('companion-pair-code');
  const modal = document.getElementById('modal-companion-pair');
  if (clientEl) clientEl.innerText = clientName || 'Navegador Web';
  if (codeEl) codeEl.innerText = code || '------';
  if (modal) modal.classList.add('active');
};

window.authorizeCompanionPair = async function () {
  if (!state.pendingCompanionCode) return;
  try {
    const res = await callApi('confirm_pending_pair', state.pendingCompanionCode);
    if (res && res.success) {
      triggerToast('Extensão de navegador autorizada com sucesso', 3);
      const modal = document.getElementById('modal-companion-pair');
      if (modal) modal.classList.remove('active');
      state.pendingCompanionCode = null;
      loadCompanionStatus();
    } else {
      triggerToast(res?.error || 'Falha ao autorizar pareamento', 3);
    }
  } catch (err) {
    console.error('Erro ao confirmar pareamento:', err);
  }
};

window.rejectCompanionPair = async function () {
  try {
    await callApi('reject_pending_pair');
  } catch (err) {
    console.error('Erro ao rejeitar pareamento:', err);
  }
  const modal = document.getElementById('modal-companion-pair');
  if (modal) modal.classList.remove('active');
  state.pendingCompanionCode = null;
};

window.revokeCompanionClient = async function (token) {
  if (!confirm('Deseja realmente revogar o acesso desta extensão?')) return;
  try {
    const res = await callApi('revoke_paired_client', token);
    if (res && res.success) {
      triggerToast('Acesso da extensão revogado', 3);
      loadCompanionStatus();
    }
  } catch (err) {
    console.error('Erro ao revogar extensão:', err);
  }
};

async function loadCompanionStatus() {
  try {
    const status = await callApi('get_companion_status');
    if (!status) return;

    const badge = document.getElementById('companion-status-badge');
    if (badge) {
      if (status.running) {
        badge.innerText = `🟢 Ativo (127.0.0.1:${status.port})`;
        badge.style.background = 'rgba(34, 197, 94, 0.15)';
        badge.style.color = '#4ade80';
      } else {
        badge.innerText = '⚪ Inativo';
        badge.style.background = 'rgba(156, 163, 175, 0.15)';
        badge.style.color = '#9ca3af';
      }
    }

    const countBadge = document.getElementById('companion-paired-count');
    const pairedList = document.getElementById('companion-paired-list');
    const clients = status.paired_clients || [];

    if (countBadge) {
      countBadge.innerText = `${clients.length} ${clients.length === 1 ? 'conectada' : 'conectadas'}`;
    }

    if (pairedList) {
      if (clients.length === 0) {
        pairedList.innerHTML = '<div style="color: var(--text-muted); text-align: center; padding: 8px;">Nenhuma extensão conectada ainda.</div>';
      } else {
        pairedList.innerHTML = clients.map((c) => {
          const dateStr = c.created_at ? new Date(c.created_at * 1000).toLocaleDateString('pt-BR') : '';
          return `
            <div class="paired-client-row">
              <div class="paired-client-info">
                <span class="paired-client-name">${escapeHtml(c.client_name)}</span>
                <span class="paired-client-meta">Token: ${escapeHtml(c.token_preview)} ${dateStr ? `• ${dateStr}` : ''}</span>
              </div>
              <button type="button" class="btn-danger-ghost" style="padding: 4px 8px; font-size: 11px;" onclick="revokeCompanionClient('${escapeAttr(c.token)}')">
                Revogar
              </button>
            </div>
          `;
        }).join('');
      }
    }

    // Se houver pedido pendente e modal não estiver ativo
    if (status.pending_pair && !document.getElementById('modal-companion-pair')?.classList.contains('active')) {
      window.onCompanionPairRequest(status.pending_pair.code, status.pending_pair.client_name);
    }
  } catch (err) {
    console.error('Erro ao carregar status do companion:', err);
  }
}


/* ==========================================================================
   AegisCore v2.1.0 — Gaveta Lateral de Inspeção (Vault Inspector Drawer)
   ========================================================================== */

function openDetailDrawer(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;
  const wasDifferent = state.selectedEntryId !== entryId;
  state.selectedEntryId = entryId;
  state.drawerPassVisible = false;
  state.drawerNoteVisible = false;
  state.drawerHistoryOpen = false;
  state.drawerRevealedFields = {};
  state.drawerRevealedHistory = {};
  callApi('set_active_entry', entryId).catch(() => {});

  document.querySelectorAll('.credential-card, .credential-row').forEach((el) => {
    el.classList.toggle('selected', el.dataset.id === entryId);
  });

  renderDetailDrawer(wasDifferent);
  document.body.classList.add('inspector-open');
  const backdrop = document.getElementById('detail-drawer-backdrop');
  if (backdrop) backdrop.classList.add('active');
}

function closeDetailDrawer() {
  state.selectedEntryId = null;
  state.drawerPassVisible = false;
  state.drawerNoteVisible = false;
  state.drawerHistoryOpen = false;
  state.drawerRevealedFields = {};
  state.drawerRevealedHistory = {};
  document.body.classList.remove('inspector-open');
  const backdrop = document.getElementById('detail-drawer-backdrop');
  if (backdrop) backdrop.classList.remove('active');
  document.querySelectorAll('.credential-card, .credential-row').forEach((el) => {
    el.classList.remove('selected');
  });
}

window.toggleDrawerNotes = function () {
  state.drawerNoteVisible = !state.drawerNoteVisible;
  renderDetailDrawer(false);
};

window.toggleDrawerPassword = function () {
  state.drawerPassVisible = !state.drawerPassVisible;
  renderDetailDrawer();
};

window.toggleDrawerHistory = function () {
  state.drawerHistoryOpen = !state.drawerHistoryOpen;
  renderDetailDrawer();
};

window.toggleDrawerCustomField = function (idx) {
  state.drawerRevealedFields[idx] = !state.drawerRevealedFields[idx];
  renderDetailDrawer();
};

window.toggleDrawerHistoryItem = function (idx) {
  state.drawerRevealedHistory[idx] = !state.drawerRevealedHistory[idx];
  renderDetailDrawer();
};

window.copyDrawerCustomField = async function (idx) {
  const entry = state.entries.find((e) => e.id === state.selectedEntryId);
  const cf = entry?.custom_fields?.[idx];
  if (!cf || !cf.value) return;
  const isSens = Boolean(cf.sensitive);
  const res = await callApi('copy_to_clipboard', cf.value, isSens);
  const timeout = isSens ? ((res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15)) : 3;
  triggerToast(`${cf.label || 'Campo'} copiado`, timeout);
};

window.copyHistoryPassword = async function (idx) {
  const entry = state.entries.find((e) => e.id === state.selectedEntryId);
  const item = entry?.password_history?.[idx];
  if (!item || !item.senha) return;
  const res = await callApi('copy_to_clipboard', item.senha, true);
  const timeout = (res && res.timeout) ? res.timeout : (state.settings?.clipboard_clear_seconds || 15);
  triggerToast('Senha anterior copiada com segurança', timeout);
};

function renderDetailDrawer(animate = false) {
  const entry = state.entries.find((e) => e.id === state.selectedEntryId);
  if (!entry) {
    closeDetailDrawer();
    return;
  }

  const bodyForAnim = document.getElementById('drawer-body-content');
  if (animate && bodyForAnim) {
    bodyForAnim.classList.remove('drawer-animating');
    void bodyForAnim.offsetWidth;
    bodyForAnim.classList.add('drawer-animating');
  }

  const badgeEl = document.getElementById('drawer-service-badge');
  const titleEl = document.getElementById('drawer-service-name');
  const metaEl = document.getElementById('drawer-service-meta');
  const favBtn = document.getElementById('drawer-btn-fav');
  const bodyEl = document.getElementById('drawer-body-content');

  const isNote = (entry.type || 'login') === 'note';
  const initials = (entry.servico || 'AC')
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const monogramBg = getServiceMonogramStyle(entry.servico);
  const siteUrl = isNote ? '' : getServiceUrl(entry);
  const strength = isNote ? { cls: 'strong', bits: 0, label: '', color: '#22c55e', percent: 100 } : estimatePasswordStrength(entry.senha, entry.id);
  const remainingNow = 30 - (Math.floor(Date.now() / 1000) % 30);
  const totpRaw = !isNote ? (state.totpTokens[entry.id]?.code || '') : '';
  const totpFormatted = totpRaw
    ? (totpRaw.length === 6 ? `${totpRaw.slice(0, 3)} ${totpRaw.slice(3)}` : totpRaw)
    : '--- ---';

  if (badgeEl) {
    badgeEl.classList.remove('has-logo');
    badgeEl.classList.toggle('is-note', isNote);
    badgeEl.style.background = monogramBg;
    badgeEl.innerHTML = isNote
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>'
      : buildServiceBadgeInner(entry, initials);
  }
  if (titleEl) titleEl.innerText = entry.servico || 'Sem título';
  if (metaEl) metaEl.innerText = entry.atualizado_em ? `Atualizado em ${entry.atualizado_em}` : (entry.criado_em || 'Protegido localmente');

  if (favBtn) {
    const isFav = Boolean(entry.favorito);
    favBtn.classList.toggle('active', isFav);
    favBtn.title = isFav ? 'Remover dos favoritos' : 'Adicionar aos favoritos';
    favBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
      </svg>
    `;
  }

  if (!bodyEl) return;

  const categoria = (entry.categoria || 'Geral').trim() || 'Geral';
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  const customFields = Array.isArray(entry.custom_fields) ? entry.custom_fields : [];
  const history = !isNote && Array.isArray(entry.password_history) ? entry.password_history : [];
  const isTrashed = Boolean(entry.deleted_at);

  const btnEdit = document.getElementById('drawer-btn-edit');
  const btnAutotype = document.getElementById('drawer-btn-autotype');
  if (btnEdit) btnEdit.style.display = isTrashed ? 'none' : 'inline-flex';
  if (btnAutotype) {
    if (isTrashed) {
      btnAutotype.innerText = 'Restaurar da Lixeira';
      btnAutotype.onclick = (e) => restoreEntry(entry.id, e);
    } else if (isNote) {
      btnAutotype.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copiar Nota Segura`;
      btnAutotype.onclick = (e) => copyNoteContent(entry.id, e);
    } else {
      btnAutotype.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="8" x2="6.01" y2="8"/><line x1="10" y1="8" x2="10.01" y2="8"/><line x1="14" y1="8" x2="14.01" y2="8"/><line x1="18" y1="8" x2="18.01" y2="8"/><line x1="7" y1="16" x2="17" y2="16"/></svg> Auto-Type (Ctrl+Alt+V)`;
      btnAutotype.onclick = null;
    }
  }

  const customFieldsHtml = customFields.length > 0
    ? customFields
        .map((cf, idx) => {
          const masked = Boolean(cf.sensitive) && !state.drawerRevealedFields[idx];
          return `
            <div class="drawer-field-card">
              <div class="drawer-field-top">
                <span class="drawer-field-label">${escapeHtml(cf.label || 'Campo')}</span>
                ${cf.sensitive ? '<span class="tag-chip">Oculto</span>' : ''}
              </div>
              <div class="drawer-field-value-row">
                <div class="drawer-field-value ${cf.sensitive ? 'mono' : ''}">
                  ${masked ? '••••••••••••' : escapeHtml(cf.value || '')}
                </div>
                <div class="drawer-field-actions">
                  ${
                    cf.sensitive
                      ? `<button type="button" class="btn-icon-btn" title="Mostrar/Ocultar" onclick="toggleDrawerCustomField(${idx})">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                        </button>`
                      : ''
                  }
                  <button type="button" class="btn-secondary" style="padding: 4px 9px; font-size: 11px;" onclick="copyDrawerCustomField(${idx})">Copiar</button>
                </div>
              </div>
            </div>
          `;
        })
        .join('')
    : '';

  const historyHtml = history.length > 0
    ? `<div class="drawer-field-card">
        <button type="button" class="drawer-history-toggle" onclick="toggleDrawerHistory()">
          <span>Histórico de Senhas (${history.length})</span>
          <span>${state.drawerHistoryOpen ? '▲' : '▼'}</span>
        </button>
        ${
          state.drawerHistoryOpen
            ? `<div class="drawer-history-list">
                ${history
                  .map((h, idx) => {
                    const vis = Boolean(state.drawerRevealedHistory[idx]);
                    return `
                      <div class="history-item-row">
                        <div class="history-item-info">
                          <div class="history-item-pass">${vis ? escapeHtml(h.senha) : '••••••••••••'}</div>
                          <div class="history-item-date">Substituída em ${escapeHtml(h.alterada_em || '—')}</div>
                        </div>
                        <div class="drawer-field-actions">
                          <button type="button" class="btn-icon-btn" title="Mostrar/Ocultar" onclick="toggleDrawerHistoryItem(${idx})">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                          </button>
                          <button type="button" class="btn-secondary" style="padding: 3px 8px; font-size: 10.5px;" onclick="copyHistoryPassword(${idx})">Copiar</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : ''
        }
      </div>`
    : '';

  const loginFieldsHtml = isNote
    ? ''
    : `
    <div class="drawer-field-card">
      <div class="drawer-field-top">
        <span class="drawer-field-label">Usuário / E-mail</span>
      </div>
      <div class="drawer-field-value-row">
        <div class="drawer-field-value">${escapeHtml(entry.usuario || 'Não informado')}</div>
        <div class="drawer-field-actions">
          <button type="button" class="btn-secondary" style="padding: 5px 10px; font-size: 11px;" onclick="copyUser('${entry.id}', event)">Copiar</button>
        </div>
      </div>
    </div>

    <div class="drawer-field-card">
      <div class="drawer-field-top">
        <span class="drawer-field-label">Senha</span>
        <span class="strength-pill ${strength.cls}">
          <span class="strength-dot"></span>${strength.label} • ${strength.bits} bits
        </span>
      </div>
      <div class="drawer-field-value-row">
        <div class="drawer-field-value mono" style="${state.drawerPassVisible ? 'color: #ffffff;' : ''}">
          ${state.drawerPassVisible ? escapeHtml(entry.senha || '') : '••••••••••••••••'}
        </div>
        <div class="drawer-field-actions">
          <button type="button" class="btn-icon-btn" title="${state.drawerPassVisible ? 'Ocultar senha' : 'Revelar senha'}" onclick="toggleDrawerPassword()">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          </button>
          <button type="button" class="btn-primary" style="padding: 5px 10px; font-size: 11px;" onclick="copyPassword('${entry.id}', event)">Copiar</button>
        </div>
      </div>
      <div class="entropy-track" style="margin-top: 10px;">
        <div class="entropy-fill" style="width: ${strength.percent}%; background: ${strength.color};"></div>
      </div>
    </div>

    ${
      entry.totp_secret
        ? `<div class="drawer-field-card drawer-totp-card">
            <div class="drawer-field-top">
              <span class="drawer-field-label" style="color: var(--gold-primary);">Autenticador 2FA / TOTP</span>
              ${buildTotpRingHtml(remainingNow)}
            </div>
            <div class="drawer-field-value-row">
              <div class="drawer-totp-code" id="drawer-totp-val-${entry.id}">${totpFormatted}</div>
              <button type="button" class="btn-totp-copy" onclick="copyTotp('${entry.id}', event)">Copiar 2FA</button>
            </div>
          </div>`
        : ''
    }

    ${
      siteUrl
        ? `<div class="drawer-field-card">
            <div class="drawer-field-top">
              <span class="drawer-field-label">Website / URL</span>
            </div>
            <div class="drawer-field-value-row">
              <a class="drawer-url-link" onclick="openServiceUrl('${entry.id}', event)">${escapeHtml(entry.url || siteUrl)}</a>
              <button type="button" class="btn-secondary" style="padding: 5px 10px; font-size: 11px;" onclick="openServiceUrl('${entry.id}', event)">Abrir</button>
            </div>
          </div>`
        : ''
    }
  `;

  bodyEl.innerHTML = `
    <div class="card-tags-row" style="margin-bottom: 0;">
      ${isNote ? '<span class="note-type-pill">Nota Segura</span>' : ''}
      <span class="folder-chip">📁 ${escapeHtml(categoria)}</span>
      ${tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}
      ${isTrashed ? `<span class="strength-pill weak"><span class="strength-dot"></span>Na Lixeira (${escapeHtml(entry.deleted_at)})</span>` : ''}
    </div>

    ${loginFieldsHtml}

    ${customFieldsHtml}

    ${
      entry.notas
        ? `<div class="drawer-field-card">
            <div class="drawer-field-top">
              <span class="drawer-field-label">${isNote ? 'Conteúdo da Nota Segura' : 'Notas Seguras (Protegidas)'}</span>
              <div style="display: flex; gap: 6px;">
                <button type="button" class="btn-secondary" style="padding: 3px 9px; font-size: 10.5px;" onclick="toggleDrawerNotes()">
                  ${state.drawerNoteVisible ? 'Ocultar' : 'Revelar'}
                </button>
                <button type="button" class="btn-secondary" style="padding: 3px 9px; font-size: 10.5px;" onclick="copyNoteContent('${entry.id}', event)">Copiar</button>
              </div>
            </div>
            ${
              state.drawerNoteVisible
                ? `<div class="drawer-notes-content">${escapeHtml(entry.notas)}</div>`
                : `<div class="drawer-notes-masked">
                    ••••••••••••••••••••••••••••••••••
                    <div class="drawer-notes-hint">Oculto contra shoulder surfing. Clique em Revelar para ler.</div>
                  </div>`
            }
          </div>`
        : ''
    }

    ${historyHtml}

    <div class="drawer-meta-grid">
      <div class="drawer-meta-box">
        <div class="drawer-meta-label">Criado em</div>
        <div class="drawer-meta-val">${escapeHtml(entry.criado_em || '—')}</div>
      </div>
      <div class="drawer-meta-box">
        <div class="drawer-meta-label">Última atualização</div>
        <div class="drawer-meta-val">${escapeHtml(entry.atualizado_em || entry.criado_em || '—')}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   AegisCore v2.1.0 — Paleta de Comandos (Command Palette Ctrl+K)
   ========================================================================== */

function getQuickCommands() {
  return [
    {
      type: 'command',
      id: 'cmd-new',
      title: 'Nova credencial (Login)',
      subtitle: 'Adicionar um novo login ou token 2FA ao cofre',
      tag: 'Ação',
      icon: '+',
      run: () => openEntryModal(null, 'login'),
    },
    {
      type: 'command',
      id: 'cmd-new-note',
      title: 'Nova Nota Segura',
      subtitle: 'Guardar documento, licença ou códigos confidenciais',
      tag: 'Nota',
      icon: '📄',
      run: () => openEntryModal(null, 'note'),
    },
    {
      type: 'command',
      id: 'cmd-vaults',
      title: 'Gerenciar Cofres (Alternar / Criar)',
      subtitle: 'Trocar entre cofres separados ou criar novo cofre',
      tag: 'Cofres',
      icon: '🗄',
      run: () => openVaultsModal(),
    },
    {
      type: 'command',
      id: 'cmd-change-master',
      title: 'Alterar Senha Mestra',
      subtitle: 'Re-criptografar o cofre ativo com nova senha mestra',
      tag: 'Segurança',
      icon: '🔑',
      run: () => openChangeMasterModal(),
    },
    {
      type: 'command',
      id: 'cmd-gen',
      title: 'Gerador de senhas e frases-senha',
      subtitle: 'Criar senha aleatória ou frase Diceware de alta entropia',
      tag: 'Ferramenta',
      icon: '⚡',
      run: () => openGenModal(),
    },
    {
      type: 'command',
      id: 'cmd-toggle-view',
      title: state.viewMode === 'list' ? 'Mudar para visualização em Grade' : 'Mudar para Lista Compacta',
      subtitle: 'Alternar densidade de exibição das credenciais',
      tag: 'Visual',
      icon: '⊞',
      run: () => setViewMode(state.viewMode === 'list' ? 'grid' : 'list', true),
    },
    {
      type: 'command',
      id: 'cmd-health',
      title: 'Abrir Saúde do Cofre',
      subtitle: 'Auditoria de entropia, senhas reutilizadas e cobertura 2FA',
      tag: 'Auditoria',
      icon: '🛡',
      run: () => switchView('health'),
    },
    {
      type: 'command',
      id: 'cmd-io',
      title: 'Importar / Exportar CSV',
      subtitle: 'Migrar senhas do Chrome, Edge, Bitwarden ou fazer backup',
      tag: 'Dados',
      icon: '⇅',
      run: () => openIoModal(),
    },
    {
      type: 'command',
      id: 'cmd-settings',
      title: 'Central de Configurações',
      subtitle: 'Auto-bloqueio, Auto-Type, Navegador e Privacidade Offline',
      tag: 'Sistema',
      icon: '⚙',
      run: () => openSettingsModal('security'),
    },
    {
      type: 'command',
      id: 'cmd-updates',
      title: 'Verificar atualizações do AegisCore',
      subtitle: 'Consultar GitHub Releases e instalar nova versão com 1 clique',
      tag: 'Update',
      icon: '↻',
      run: () => checkForUpdatesManual(true),
    },
    {
      type: 'command',
      id: 'cmd-lock',
      title: 'Bloquear cofre agora',
      subtitle: 'Higienizar memória RAM e trancar a sessão imediatamente',
      tag: 'Segurança',
      icon: '🔒',
      run: () => handleLock(false),
    },
  ];
}

function openCommandPalette() {
  const backdrop = document.getElementById('command-palette-backdrop');
  const input = document.getElementById('palette-input');
  if (!backdrop || !input) return;

  state.paletteOpen = true;
  state.paletteIndex = 0;
  input.value = '';
  renderCommandPalette('');
  backdrop.classList.add('active');
  setTimeout(() => input.focus(), 20);
}

function closeCommandPalette() {
  state.paletteOpen = false;
  const backdrop = document.getElementById('command-palette-backdrop');
  if (backdrop) backdrop.classList.remove('active');
}

function renderCommandPalette(rawQuery) {
  const resultsEl = document.getElementById('palette-results');
  if (!resultsEl) return;

  const q = String(rawQuery || '').trim().toLowerCase();
  const matchedEntries = state.entries
    .filter((item) => {
      if (item.deleted_at) return false;
      if (!q) return true;
      const tagsStr = Array.isArray(item.tags) ? item.tags.join(' ').toLowerCase() : '';
      return (
        item.servico.toLowerCase().includes(q) ||
        (item.usuario && item.usuario.toLowerCase().includes(q)) ||
        (item.url && item.url.toLowerCase().includes(q)) ||
        (item.notas && item.notas.toLowerCase().includes(q)) ||
        (item.categoria && item.categoria.toLowerCase().includes(q)) ||
        tagsStr.includes(q)
      );
    })
    .slice(0, 8)
    .map((entry) => {
      const isNote = (entry.type || 'login') === 'note';
      return {
        type: 'entry',
        id: entry.id,
        entry,
        title: entry.servico,
        subtitle: isNote ? `Nota Segura • ${entry.categoria || 'Geral'}` : (entry.usuario || entry.url || 'Credencial protegida'),
        tag: isNote ? 'Nota' : (entry.totp_secret ? '2FA' : 'Login'),
        icon: isNote ? '📄' : (entry.servico || 'AC').slice(0, 2).toUpperCase(),
      };
    });

  const matchedCommands = getQuickCommands().filter((cmd) => {
    if (!q) return true;
    return cmd.title.toLowerCase().includes(q) || cmd.subtitle.toLowerCase().includes(q) || cmd.tag.toLowerCase().includes(q);
  });

  state.paletteItems = [...matchedEntries, ...matchedCommands];
  if (state.paletteIndex >= state.paletteItems.length) {
    state.paletteIndex = 0;
  }

  if (state.paletteItems.length === 0) {
    resultsEl.innerHTML = '<div class="palette-empty">Nenhuma credencial ou comando encontrado para esta busca.</div>';
    return;
  }

  let html = '';
  let idx = 0;

  if (matchedEntries.length > 0) {
    html += '<div class="palette-group-title">Credenciais</div>';
    matchedEntries.forEach((item) => {
      const activeCls = idx === state.paletteIndex ? 'active' : '';
      html += `
        <div class="palette-item ${activeCls}" data-palette-idx="${idx}">
          <div class="palette-item-left">
            <div class="palette-item-icon">${escapeHtml(item.icon)}</div>
            <div class="palette-item-text">
              <div class="palette-item-title">${escapeHtml(item.title)}</div>
              <div class="palette-item-sub">${escapeHtml(item.subtitle)}</div>
            </div>
          </div>
          <span class="palette-item-tag">${escapeHtml(item.tag)}</span>
        </div>
      `;
      idx++;
    });
  }

  if (matchedCommands.length > 0) {
    html += '<div class="palette-group-title">Comandos Rápidos</div>';
    matchedCommands.forEach((item) => {
      const activeCls = idx === state.paletteIndex ? 'active' : '';
      html += `
        <div class="palette-item ${activeCls}" data-palette-idx="${idx}">
          <div class="palette-item-left">
            <div class="palette-item-icon">${escapeHtml(item.icon)}</div>
            <div class="palette-item-text">
              <div class="palette-item-title">${escapeHtml(item.title)}</div>
              <div class="palette-item-sub">${escapeHtml(item.subtitle)}</div>
            </div>
          </div>
          <span class="palette-item-tag">${escapeHtml(item.tag)}</span>
        </div>
      `;
      idx++;
    });
  }

  resultsEl.innerHTML = html;

  resultsEl.querySelectorAll('.palette-item').forEach((el) => {
    el.addEventListener('mouseenter', () => {
      const i = parseInt(el.getAttribute('data-palette-idx'), 10);
      if (!isNaN(i)) {
        state.paletteIndex = i;
        updatePaletteHighlight();
      }
    });
    el.addEventListener('click', (e) => {
      const i = parseInt(el.getAttribute('data-palette-idx'), 10);
      executePaletteItem(i, e);
    });
  });
}

function updatePaletteHighlight() {
  const resultsEl = document.getElementById('palette-results');
  if (!resultsEl) return;
  resultsEl.querySelectorAll('.palette-item').forEach((el) => {
    const i = parseInt(el.getAttribute('data-palette-idx'), 10);
    const isActive = i === state.paletteIndex;
    el.classList.toggle('active', isActive);
    if (isActive) {
      el.scrollIntoView({ block: 'nearest' });
    }
  });
}

function executePaletteItem(index, event = null) {
  const item = state.paletteItems[index];
  if (!item) return;

  closeCommandPalette();

  if (item.type === 'command') {
    item.run();
    return;
  }

  if (event && event.altKey) {
    if ((item.entry?.type || 'login') !== 'note') {
      triggerAutoType(item.id);
    }
    return;
  }
  if (event && event.shiftKey) {
    if ((item.entry?.type || 'login') === 'note') {
      copyNoteContent(item.id);
    } else {
      copyPassword(item.id);
    }
    return;
  }

  switchView('credentials');
  openDetailDrawer(item.id);
}

function handlePaletteKeydown(e) {
  if (!state.paletteOpen) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (state.paletteItems.length > 0) {
      state.paletteIndex = (state.paletteIndex + 1) % state.paletteItems.length;
      updatePaletteHighlight();
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (state.paletteItems.length > 0) {
      state.paletteIndex = (state.paletteIndex - 1 + state.paletteItems.length) % state.paletteItems.length;
      updatePaletteHighlight();
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    executePaletteItem(state.paletteIndex, e);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeCommandPalette();
  }
}

/* ==========================================================================
   AegisCore v2.1.0 — Auto-Updater UI (Banner, Modal & Download 1-Clique)
   ========================================================================== */

async function loadAppVersionLabel() {
  try {
    const res = await callApi('get_app_version');
    if (res && res.version) {
      const sideVer = document.getElementById('sidebar-app-version');
      if (sideVer) sideVer.innerText = `Vault Engine • v${res.version}`;
      const tagVer = document.getElementById('settings-version-tag');
      if (tagVer) tagVer.innerText = `v${res.version}`;
      const authVer = document.getElementById('auth-version-tag');
      if (authVer) authVer.innerText = `AegisCore v${res.version}`;
    }
  } catch (err) {
    // Silencioso
  }
}

async function checkForUpdatesSilent() {
  try {
    const res = await callApi('check_for_updates');
    if (res && res.success && res.update_available) {
      state.updateInfo = res;
      showUpdateBanner(res);
    }
  } catch (err) {
    // Offline ou indisponível: ignora silenciosamente
  }
}

async function checkForUpdatesManual(fromPalette = false) {
  const statusEl = document.getElementById('update-check-status');
  const btn = document.getElementById('btn-check-updates-now');

  if (statusEl) {
    statusEl.innerText = 'Consultando GitHub Releases...';
    statusEl.style.color = 'var(--gold-sand)';
  }
  if (btn) btn.disabled = true;

  try {
    const res = await callApi('check_for_updates');
    if (res && res.success) {
      state.updateInfo = res;
      if (res.update_available) {
        showUpdateBanner(res);
        if (statusEl) {
          statusEl.innerText = `Nova versão v${res.latest_version} disponível!`;
          statusEl.style.color = 'var(--accent-green)';
        }
        closeSettingsModal();
        openUpdateModal();
      } else {
        const msg = `Você já está na versão mais recente (v${res.current_version}).`;
        if (statusEl) {
          statusEl.innerText = msg;
          statusEl.style.color = 'var(--accent-green)';
        }
        if (fromPalette) triggerToast(msg, 4);
      }
    } else {
      const errMsg = res?.error || 'Não foi possível verificar atualizações.';
      if (statusEl) {
        statusEl.innerText = errMsg;
        statusEl.style.color = 'var(--accent-red)';
      }
      if (fromPalette) triggerToast(errMsg, 4);
    }
  } catch (err) {
    if (statusEl) {
      statusEl.innerText = 'Falha de conexão ao verificar atualizações.';
      statusEl.style.color = 'var(--accent-red)';
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function showUpdateBanner(info) {
  const banner = document.getElementById('update-banner');
  const textEl = document.getElementById('update-banner-text');
  if (!banner || !textEl) return;

  const ver = info?.latest_version ? `v${info.latest_version}` : 'nova versão';
  textEl.innerHTML = `Nova atualização disponível: <strong>${escapeHtml(ver)}</strong> — Clique aqui para atualizar`;
  banner.style.display = 'flex';
}

function openUpdateModal() {
  const info = state.updateInfo;
  if (!info || !info.update_available) return;

  const modal = document.getElementById('modal-update');
  const curEl = document.getElementById('update-current-ver');
  const latEl = document.getElementById('update-latest-ver');
  const notesEl = document.getElementById('update-modal-notes');
  const progressWrap = document.getElementById('update-progress-wrap');
  const errBox = document.getElementById('update-modal-error');
  const btnInstall = document.getElementById('btn-update-install');

  if (curEl) curEl.innerText = `v${info.current_version || '2.1.0'}`;
  if (latEl) latEl.innerText = `v${info.latest_version || ''}`;
  if (notesEl) {
    notesEl.innerText =
      info.release_notes ||
      'Nova versão pronta para instalação segura. Seu cofre e configurações em %APPDATA%\\AegisCore serão preservados.';
  }
  if (progressWrap) progressWrap.style.display = 'none';
  if (errBox) errBox.style.display = 'none';
  if (btnInstall) {
    btnInstall.disabled = false;
    btnInstall.innerText = 'Baixar e Atualizar Agora';
  }

  if (modal) modal.classList.add('active');
}

function closeUpdateModal() {
  if (state.updateDownloading) return;
  const modal = document.getElementById('modal-update');
  if (modal) modal.classList.remove('active');
}

window.onUpdateDownloadProgress = function (pct) {
  const fill = document.getElementById('update-progress-fill');
  const pctEl = document.getElementById('update-progress-pct');
  const textEl = document.getElementById('update-progress-text');
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  if (fill) fill.style.width = `${safePct}%`;
  if (pctEl) pctEl.innerText = `${safePct}%`;
  if (textEl) {
    textEl.innerText = safePct >= 100 ? 'Verificando integridade SHA-256 e iniciando instalador...' : 'Baixando instalador oficial...';
  }
};

async function handleInstallUpdate() {
  if (state.updateDownloading) return;
  state.updateDownloading = true;

  const progressWrap = document.getElementById('update-progress-wrap');
  const errBox = document.getElementById('update-modal-error');
  const btnInstall = document.getElementById('btn-update-install');
  const btnLater = document.getElementById('btn-update-later');

  if (errBox) errBox.style.display = 'none';
  if (progressWrap) progressWrap.style.display = 'block';
  window.onUpdateDownloadProgress(5);

  if (btnInstall) {
    btnInstall.disabled = true;
    btnInstall.innerText = 'Atualizando...';
  }
  if (btnLater) btnLater.disabled = true;

  try {
    const res = await callApi('install_update');
    if (res && res.success) {
      window.onUpdateDownloadProgress(100);
      triggerToast('Instalador iniciado! O AegisCore será reiniciado na nova versão...', 5);
    } else {
      state.updateDownloading = false;
      if (btnInstall) {
        btnInstall.disabled = false;
        btnInstall.innerText = 'Tentar novamente';
      }
      if (btnLater) btnLater.disabled = false;
      if (errBox) {
        errBox.innerText = res?.error || 'Erro ao baixar ou iniciar a atualização.';
        errBox.style.display = 'block';
      }
    }
  } catch (err) {
    state.updateDownloading = false;
    if (btnInstall) {
      btnInstall.disabled = false;
      btnInstall.innerText = 'Tentar novamente';
    }
    if (btnLater) btnLater.disabled = false;
    if (errBox) {
      errBox.innerText = 'Falha inesperada durante a atualização.';
      errBox.style.display = 'block';
    }
  }
}


/* ==========================================================================
   AegisCore v3.0.0 — Helpers de Interface Desert Gold 3.0
   ========================================================================== */

function toggleSidebarCollapsed() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  const sidebar = document.getElementById('app-sidebar');
  if (sidebar) {
    sidebar.classList.toggle('collapsed', state.sidebarCollapsed);
  }
}

function extractCleanDomain(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  const trimmed = urlStr.trim();
  if (!trimmed) return '';
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(normalized).hostname || '';
    return host.replace(/^www\./i, '');
  } catch (e) {
    return trimmed.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0];
  }
}

function updateEcosystemStatusDots() {
  const dotExt = document.getElementById('eco-dot-ext');
  const dotBkp = document.getElementById('eco-dot-backup');
  if (dotExt) {
    const extEnabled = state.settings?.browser_integration_enabled !== false;
    dotExt.classList.toggle('online', extEnabled);
    dotExt.classList.toggle('warn', !extEnabled);
  }
  if (dotBkp) {
    const hasBackup = Boolean(state.settings?.auto_backup_dir && String(state.settings.auto_backup_dir).trim());
    dotBkp.classList.toggle('online', hasBackup);
    dotBkp.classList.toggle('warn', !hasBackup);
  }
  syncFaviconsToggleButton();
}

function syncFaviconsToggleButton() {
  const btn = document.getElementById('btn-toggle-favicons');
  if (!btn) return;
  const enabled = Boolean(state.settings?.fetch_favicons);
  btn.classList.toggle('active', enabled);
  btn.title = enabled
    ? 'Logos oficiais dos sites: Ativadas (clique para voltar ao modo 100% offline)'
    : 'Logos oficiais dos sites: Desativadas / Modo Offline (clique para ativar)';
}

async function toggleFaviconsQuick() {
  const nextVal = !Boolean(state.settings?.fetch_favicons);
  state.settings.fetch_favicons = nextVal;
  syncFaviconsToggleButton();
  renderCards();
  if (state.selectedEntryId) {
    renderDetailDrawer(false);
  }
  try {
    await callApi('update_settings', { fetch_favicons: nextVal });
  } catch (err) {
    console.error('Erro ao salvar preferência de logos:', err);
  }
  triggerToast(
    nextVal
      ? 'Logos oficiais dos sites ativadas'
      : 'Modo 100% Offline: exibindo monogramas locais',
    3
  );
}

/* ==========================================================================
   AegisCore v3.1.0 — Troca de Senha Mestra, Backup .aegis & Múltiplos Cofres
   ========================================================================== */

function openChangeMasterModal() {
  closeSettingsModal();
  const modal = document.getElementById('modal-change-master');
  ['cm-current-pass', 'cm-new-pass', 'cm-confirm-pass'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const errBox = document.getElementById('cm-error');
  if (errBox) errBox.style.display = 'none';
  updateEntropyMeter('', 'cm-meter-fill', 'cm-meter-label', 'cm-meter-bits');
  if (modal) modal.classList.add('active');
  const cur = document.getElementById('cm-current-pass');
  if (cur) cur.focus();
}

function closeChangeMasterModal() {
  const modal = document.getElementById('modal-change-master');
  if (modal) modal.classList.remove('active');
}

async function handleChangeMasterPassword(e) {
  if (e) e.preventDefault();
  const cur = document.getElementById('cm-current-pass')?.value || '';
  const next = document.getElementById('cm-new-pass')?.value || '';
  const conf = document.getElementById('cm-confirm-pass')?.value || '';
  const errBox = document.getElementById('cm-error');

  if (!cur || !next) {
    showError(errBox, 'Preencha a senha atual e a nova senha mestra.');
    return;
  }
  if (next !== conf) {
    showError(errBox, 'A confirmação da nova senha não confere.');
    return;
  }
  if (cur === next) {
    showError(errBox, 'A nova senha mestra deve ser diferente da atual.');
    return;
  }

  if (errBox) errBox.style.display = 'none';
  const btn = document.getElementById('btn-submit-change-master');
  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Re-criptografando...';
  }

  try {
    const res = await callApi('change_master_password', cur, next);
    if (res && res.success) {
      closeChangeMasterModal();
      triggerToast('Senha Mestra alterada e cofre re-criptografado com sucesso!', 4);
    } else {
      showError(errBox, res?.error || 'Não foi possível alterar a senha mestra.');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = 'Re-criptografar Cofre';
    }
  }
}

async function handleExportAegisBackup() {
  const useVaultKey = Boolean(document.getElementById('aegis-export-use-vault-key')?.checked);
  const customPass = document.getElementById('aegis-export-pass')?.value || '';

  if (!useVaultKey && !customPass) {
    alert('Defina uma senha para proteger o arquivo .aegis ou marque para usar a senha atual do cofre.');
    return;
  }

  const res = await callApi('export_aegis_backup', customPass, useVaultKey);
  if (!res || res.cancelled) return;

  if (res.success) {
    const passInput = document.getElementById('aegis-export-pass');
    if (passInput) passInput.value = '';
    triggerToast(`Backup .aegis criptografado salvo (${res.count} itens)!`, 4);
    closeIoModal();
  } else {
    alert(res.error || 'Falha ao exportar backup .aegis.');
  }
}

async function handleImportAegisBackup() {
  const passInput = document.getElementById('aegis-import-pass');
  const modeSel = document.getElementById('aegis-import-mode');
  const pass = passInput?.value || '';
  const mode = modeSel?.value || 'merge';

  if (!pass) {
    showImportStatus('Digite a senha do backup .aegis antes de selecionar o arquivo.', true);
    return;
  }

  if (mode === 'replace') {
    const ok = confirm('Atenção: o modo "Substituir cofre atual" apagará os itens atuais em memória e os trocará pelos itens do backup .aegis. Deseja continuar?');
    if (!ok) return;
  }

  const res = await callApi('import_aegis_backup', pass, mode);
  if (!res || res.cancelled) return;

  if (res.success) {
    if (passInput) passInput.value = '';
    state.entries = res.entries || [];
    renderCards();
    updateHealthHud();
    refreshTotpTokens();
    const msg =
      mode === 'replace'
        ? `Backup .aegis restaurado (${res.added} itens)!`
        : `Backup .aegis mesclado: ${res.added} adicionados${res.skipped ? `, ${res.skipped} duplicados ignorados` : ''}.`;
    triggerToast(msg, 4);
    closeIoModal();
  } else {
    showImportStatus(res.error || 'Erro ao importar backup .aegis.', true);
  }
}

function syncVaultSelectors() {
  const vaults = Array.isArray(state.vaults) && state.vaults.length > 0
    ? state.vaults
    : [state.activeVault || { id: 'default', name: 'Cofre Principal', file: 'vault.enc' }];
  const active = state.activeVault || vaults.find((v) => v.is_active) || vaults[0];

  const sideName = document.getElementById('sidebar-active-vault-name');
  if (sideName && active) sideName.innerText = active.name || 'Cofre Principal';

  const fileTag = document.getElementById('auth-vault-file-tag');
  if (fileTag && active) fileTag.innerText = active.file || 'vault.enc';

  const authSelect = document.getElementById('auth-vault-select');
  if (authSelect) {
    authSelect.innerHTML = vaults
      .map((v) => `<option value="${escapeAttr(v.id)}" ${active && v.id === active.id ? 'selected' : ''}>${escapeHtml(v.name)}</option>`)
      .join('');
  }
}

async function openVaultsModal() {
  const res = await callApi('list_vaults');
  if (res && res.success) {
    state.vaults = res.vaults || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    syncVaultSelectors();
  }
  renderVaultsList();
  ['new-vault-name', 'new-vault-pass', 'new-vault-confirm'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const errBox = document.getElementById('new-vault-error');
  if (errBox) errBox.style.display = 'none';
  updateEntropyMeter('', 'nv-meter-fill', 'nv-meter-label', 'nv-meter-bits');

  const modal = document.getElementById('modal-vaults');
  if (modal) modal.classList.add('active');
}

function closeVaultsModal() {
  const modal = document.getElementById('modal-vaults');
  if (modal) modal.classList.remove('active');
}

function renderVaultsList() {
  const listEl = document.getElementById('vaults-list');
  if (!listEl) return;

  const vaults = state.vaults || [];
  if (vaults.length === 0) {
    listEl.innerHTML = '<div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 10px;">Nenhum cofre encontrado.</div>';
    return;
  }

  listEl.innerHTML = vaults
    .map((v) => {
      const isActive = Boolean(v.is_active || (state.activeVault && state.activeVault.id === v.id));
      return `
        <div class="vault-item-row ${isActive ? 'active' : ''}">
          <div class="vault-item-info">
            <div class="vault-item-title-row">
              <span class="vault-item-name">${escapeHtml(v.name)}</span>
              ${isActive ? '<span class="badge-tag" style="background: rgba(34, 197, 94, 0.15); color: #4ade80;">Ativo</span>' : ''}
            </div>
            <div class="vault-item-file">${escapeHtml(v.file)} ${v.exists ? '' : '• não inicializado'}</div>
          </div>
          <div class="vault-item-actions">
            ${
              !isActive
                ? `<button type="button" class="btn-primary" style="padding: 5px 10px; font-size: 11px;" onclick="handleSelectVault('${escapeAttr(v.id)}')">Alternar</button>`
                : ''
            }
            <button type="button" class="btn-secondary" style="padding: 5px 9px; font-size: 11px;" onclick="handleRenameVault('${escapeAttr(v.id)}', '${escapeAttr(v.name)}')">Renomear</button>
            ${
              !v.is_default
                ? `<button type="button" class="btn-danger-ghost" style="padding: 5px 8px; font-size: 11px;" title="Excluir cofre" onclick="handleDeleteVault('${escapeAttr(v.id)}', '${escapeAttr(v.name)}')">Excluir</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');
}

window.handleSelectVault = async function (vaultId) {
  if (!vaultId) return;
  const res = await callApi('select_vault', vaultId);
  if (!res || !res.success) {
    alert(res?.error || 'Falha ao alternar de cofre.');
    return;
  }

  state.vaults = res.vaults || [];
  if (res.active_vault) state.activeVault = res.active_vault;
  syncVaultSelectors();
  closeVaultsModal();

  // Tranca sessão na UI e exibe tela de desbloqueio (ou setup se o cofre ainda não existe)
  await handleLock(false);

  const panelUnlockWrap = document.getElementById('panel-unlock-wrap');
  const panelUnlock = document.getElementById('panel-unlock');
  const panelSetup = document.getElementById('panel-setup');
  if (res.exists) {
    if (panelUnlockWrap) panelUnlockWrap.style.display = 'flex';
    if (panelUnlock) panelUnlock.style.display = 'block';
    if (panelSetup) panelSetup.style.display = 'none';
    document.getElementById('input-unlock-pass')?.focus();
  } else {
    if (panelUnlockWrap) panelUnlockWrap.style.display = 'none';
    if (panelUnlock) panelUnlock.style.display = 'none';
    if (panelSetup) panelSetup.style.display = 'block';
    document.getElementById('input-setup-pass')?.focus();
  }

  triggerToast(`Cofre selecionado: ${state.activeVault?.name || 'Cofre'}`, 3);
};

async function handleCreateNamedVault(e) {
  if (e) e.preventDefault();
  const name = (document.getElementById('new-vault-name')?.value || '').trim();
  const pass = document.getElementById('new-vault-pass')?.value || '';
  const conf = document.getElementById('new-vault-confirm')?.value || '';
  const errBox = document.getElementById('new-vault-error');

  if (!name) {
    showError(errBox, 'Informe um nome para o novo cofre.');
    return;
  }
  if (!pass) {
    showError(errBox, 'Defina uma senha mestra para o novo cofre.');
    return;
  }
  if (pass !== conf) {
    showError(errBox, 'As senhas digitadas não conferem.');
    return;
  }

  if (errBox) errBox.style.display = 'none';
  const res = await callApi('create_named_vault', name, pass);
  if (res && res.success) {
    state.entries = res.entries || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    if (res.vaults) state.vaults = res.vaults;
    syncVaultSelectors();
    closeVaultsModal();
    showDashboard();
    triggerToast(`Novo cofre "${name}" criado e aberto!`, 4);
  } else {
    showError(errBox, res?.error || 'Falha ao criar novo cofre.');
  }
}

window.handleRenameVault = async function (vaultId, currentName) {
  const nextName = prompt('Novo nome do cofre:', currentName || '');
  if (!nextName || !nextName.trim() || nextName.trim() === currentName) return;
  const res = await callApi('rename_vault', vaultId, nextName.trim());
  if (res && res.success) {
    state.vaults = res.vaults || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    syncVaultSelectors();
    renderVaultsList();
    triggerToast('Cofre renomeado com sucesso', 3);
  } else {
    alert(res?.error || 'Erro ao renomear cofre.');
  }
};

window.handleDeleteVault = async function (vaultId, vaultName) {
  const ok = confirm(`Tem certeza que deseja excluir o cofre "${vaultName}" e seu arquivo criptografado em disco? Esta ação é irreversível.`);
  if (!ok) return;
  const res = await callApi('delete_vault', vaultId, true);
  if (res && res.success) {
    state.vaults = res.vaults || [];
    if (res.active_vault) state.activeVault = res.active_vault;
    syncVaultSelectors();
    renderVaultsList();
    if (res.was_active) {
      closeVaultsModal();
      await handleLock(false);
    }
    triggerToast(`Cofre "${vaultName}" excluído`, 3);
  } else {
    alert(res?.error || 'Erro ao excluir cofre.');
  }
};
