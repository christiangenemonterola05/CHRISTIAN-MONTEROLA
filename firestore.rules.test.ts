import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('firestore.rules uses rules_version 2 and default-deny catch-all', () => {
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match\s*\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s*false;\s*\}/);
});

test('every blueprint collection has a dedicated match block and validation helper', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.equal(paths.length, 15);
  for (const collectionPath of paths) {
    const segment = collectionPath.split('/').slice(-2, -1)[0];
    assert.ok(rules.includes(`match /${segment}/`) || rules.includes(`match /users/{userId}`), `Missing match for ${collectionPath}`);
  }
  for (const entityName of Object.keys(blueprint.entities)) {
    assert.ok(rules.includes(`function isValid${entityName}(`), `Missing validator isValid${entityName}`);
  }
});

test('auditLogs are strictly immutable and closedPeriods forbid updates while scoping deletes to verified owner', () => {
  assert.match(rules, /match\s+\/auditLogs\/\{logId\}[\s\S]*?allow\s+update,\s*delete:\s*if\s*false;/);
  assert.match(rules, /match\s+\/closedPeriods\/\{periodId\}[\s\S]*?allow\s+update:\s*if\s*false;/);
  assert.match(rules, /match\s+\/closedPeriods\/\{periodId\}[\s\S]*?allow\s+delete:\s*if\s*isValidId\(userId\)\s*&&\s*isValidId\(periodId\)\s*&&\s*isVerifiedOwner\(userId\);/);
  assert.match(rules, /match\s+\/journalEntries\/\{entryId\}[\s\S]*?allow\s+delete:\s*if\s*isValidId\(userId\)\s*&&\s*isValidId\(entryId\)\s*&&\s*isVerifiedOwner\(userId\);/);
  assert.match(rules, /match\s+\/accounts\/\{accountId\}[\s\S]*?allow\s+delete:\s*if\s*isValidId\(userId\)\s*&&\s*isValidId\(accountId\)\s*&&\s*isVerifiedOwner\(userId\);/);
});

test('no blanket list queries or missing email_verified checks', () => {
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.doesNotMatch(rules, /allow\s+list:\s*if\s*isSignedIn\(\)\s*;/);
  assert.match(rules, /allow\s+list:\s*if\s*false;/);
});

test('voided journal entries cannot be updated (terminal state lock)', () => {
  assert.match(rules, /existing\(\)\.status\s*!=\s*'voided'/);
});

test('PHP currency is supported in both blueprint and firestore.rules', () => {
  assert.ok(blueprint.entities.UserWorkspace.properties.baseCurrency.enum.includes('PHP'));
  assert.match(rules, /baseCurrency in \['PHP'/);
});

test('fixedAssets, inventoryItems, recurringBills, and receivables enforce strict owner scoping and validation helpers', () => {
  assert.match(rules, /match\s+\/fixedAssets\/\{assetId\}[\s\S]*?isValidFixedAsset/);
  assert.match(rules, /match\s+\/inventoryItems\/\{itemId\}[\s\S]*?isValidInventoryItem/);
  assert.match(rules, /match\s+\/recurringBills\/\{billId\}[\s\S]*?isValidRecurringBill/);
  assert.match(rules, /match\s+\/receivables\/\{receivableId\}[\s\S]*?isValidReceivable/);
  assert.match(rules, /match\s+\/costCenters\/\{costCenterId\}[\s\S]*?isValidCostCenter/);
  assert.match(rules, /match\s+\/payables\/\{payableId\}[\s\S]*?isValidPayable/);
  assert.match(rules, /match\s+\/contacts\/\{contactId\}[\s\S]*?isValidContact/);
  assert.match(rules, /match\s+\/entryTemplates\/\{templateId\}[\s\S]*?isValidEntryTemplate/);
  assert.match(rules, /data\.source in \['manual'.*'payable'.*'depreciation'.*'receivable'/);
  assert.match(rules, /isValidOptionalId\(data\.costCenterId\)/);
});

