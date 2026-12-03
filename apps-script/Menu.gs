/**
 * Menu.gs
 * ---------------------------------------------------------------------------
 * Custom menu "🚀 Meta Campaign Automation". Every item calls a global
 * function defined in Code.gs.
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu(APP.MENU_TITLE)
    .addItem('⚙️ Configure API Credentials', 'openCredentialsDialog')
    .addItem('🔌 Test Meta API Connection', 'testMetaConnection')
    .addSeparator()
    .addItem('✔️ Validate All Rows', 'validateAllRows')
    .addItem('✔️ Validate Selected Rows', 'validateSelectedRows')
    .addSeparator()
    .addItem('🚀 Launch All Ready Campaigns', 'launchAllReady')
    .addItem('🚀 Launch Selected Rows', 'launchSelectedRows')
    .addSeparator()
    .addItem('🔎 Verify Launched Objects in Meta', 'verifyLaunchedObjects')
    .addItem('🎯 Look Up Targeting (Selected Rows)', 'lookUpTargetingSelected')
    .addItem('📊 Refresh Dashboard', 'refreshDashboard')
    .addItem('📜 View Execution Logs', 'viewExecutionLogs')
    .addItem('♻️ Reset Failed Rows', 'resetFailedRows')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('🧰 Template')
      .addItem('Set Up / Repair Template', 'setUpTemplate')
      .addItem('Load Sample Data', 'loadSampleData')
      .addItem('Cancel Scheduled Resume', 'cancelScheduledResume'))
    .addToUi();
}

function onInstall(e) {
  onOpen(e);
}
