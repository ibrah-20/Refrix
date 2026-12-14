const { systemSettingsRepository } = require('../repositories');
const { parseUsdt, toUsdtString } = require('../utils/money');

class SettingNotConfiguredError extends Error {
  constructor(setting) {
    super(`System setting "${setting}" is not configured. It must be approved and set by the owner.`);
    this.name = 'SettingNotConfiguredError';
    this.code = 'SETTING_NOT_CONFIGURED';
    this.setting = setting;
  }
}

/** Reads a required USDT setting from system_settings. Returns a 6-decimal string. Throws if unset. */
function requireUsdtSetting(settings, column) {
  const v = settings ? settings[column] : null;
  if (v === null || v === undefined) throw new SettingNotConfiguredError(column);
  return toUsdtString(parseUsdt(String(v)));
}

/**
 * The registration fee is a FIXED USDT amount (system_settings.usdt_entry_amount, confirmed 4.00).
 * It is never derived from KES or from an exchange rate.
 */
async function getRegistrationFeeUsdt(dbClient) {
  const settings = await systemSettingsRepository.getSettings(dbClient);
  return requireUsdtSetting(settings, 'usdt_entry_amount');
}

module.exports = { getRegistrationFeeUsdt, requireUsdtSetting, SettingNotConfiguredError };
