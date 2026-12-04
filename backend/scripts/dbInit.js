// D1: Database initialization script. Run it with:
//   cd backend
//   npm run db:init
//
// It creates (only if they don't exist yet):
//   - the organization whose _id is ORG_ID
//   - the viewer account (SEED_VIEWER_USERNAME / SEED_VIEWER_PASSWORD) -> user / user
//   - the editor account (SEED_EDITOR_USERNAME / SEED_EDITOR_PASSWORD) -> admin / admin
//   - sample clients, services and events, including event registrations
//   - a second "test" organization with one client, event and service,
//     used to show organization isolation (see the README)
//   - the indexes the app depends on
//
// It is safe to run more than once: every record has a fixed _id or a unique username,
// so a second run updates/skips them instead of creating duplicates.
// It never deletes anything.

require('dotenv').config();
const mongoose = require('mongoose');
// bcryptjs = bcrypt hashing in plain JavaScript (no C++ build needed on Windows)
const bcrypt = require('bcryptjs');
const { orgs, users, clients, services, events } = require('../models/models');

// hide the strictQuery warning, same setting as app.js
mongoose.set('strictQuery', false);

const ObjectId = mongoose.Types.ObjectId;

// ---------------------------------------------------------------------------
// 1. Check the configuration before touching the database
// ---------------------------------------------------------------------------
function checkConfig() {
  const required = [
    'MONGO_URL',
    'ORG_ID',
    'SEED_VIEWER_USERNAME',
    'SEED_VIEWER_PASSWORD',
    'SEED_EDITOR_USERNAME',
    'SEED_EDITOR_PASSWORD'
  ];
  const problems = [];

  for (const name of required) {
    if (!process.env[name]) problems.push(`${name} is missing from backend/.env`);
  }
  if (process.env.MONGO_URL && !/^mongodb(\+srv)?:\/\//.test(process.env.MONGO_URL)) {
    problems.push('MONGO_URL should start with mongodb:// or mongodb+srv://');
  }
  if (process.env.ORG_ID && !/^[a-f0-9]{24}$/i.test(process.env.ORG_ID)) {
    problems.push('ORG_ID must be a 24-character hex id, e.g. 64e0380b3cc28d087655693b');
  }
  if (!process.env.JWT_SECRET) {
    // the script doesn't need it, but the backend can't log anyone in without it
    console.warn('Warning: JWT_SECRET is missing. db:init will run, but login will not work.');
  }

  if (problems.length) {
    console.error('db:init stopped, fix these in backend/.env first:');
    problems.forEach((p) => console.error(`  - ${p}`));
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 2. Sample data. Fixed ids so re-running finds the same records instead of adding new ones.
// ---------------------------------------------------------------------------
const ORG_ID = process.env.ORG_ID;
// The second organization, only used to test that organizations can't see each other's data
const OTHER_ORG_ID = '6750000000000000000000b1';

// days from today, so the dashboard's "last two months" chart always has data
function daysFromNow(days) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

const sampleServices = [
  { _id: '6750000000000000000000a1', name: 'Blood Pressure Screening', description: 'Free blood pressure checks', status: 'Active' },
  { _id: '6750000000000000000000a2', name: 'Flu Shots', description: 'Seasonal flu vaccinations', status: 'Active' },
  { _id: '6750000000000000000000a3', name: 'Nutrition Counseling', description: 'One-on-one healthy eating advice', status: 'Inactive' }
];

const sampleClients = [
  { _id: '6750000000000000000000c1', firstName: 'Maria', lastName: 'Lopez', email: 'maria.lopez@example.com', phoneNumber: { primary: '7135550101' }, address: { line1: '101 Main St', city: 'Houston', county: 'Harris', zip: '77002' } },
  { _id: '6750000000000000000000c2', firstName: 'James', lastName: 'Nguyen', email: 'james.nguyen@example.com', phoneNumber: { primary: '7135550102' }, address: { line1: '22 Elm St', city: 'Houston', county: 'Harris', zip: '77004' } },
  { _id: '6750000000000000000000c3', firstName: 'Aaliyah', lastName: 'Johnson', phoneNumber: { primary: '7135550103' }, address: { line1: '9 Oak Ave', city: 'Houston', county: 'Harris', zip: '77004' } },
  { _id: '6750000000000000000000c4', firstName: 'David', middleName: 'R', lastName: 'Patel', email: 'david.patel@example.com', phoneNumber: { primary: '2815550104', alternate: '2815550199' }, address: { line1: '450 Pine Rd', city: 'Pasadena', county: 'Harris', zip: '77506' } },
  { _id: '6750000000000000000000c5', firstName: 'Sofia', lastName: 'Garcia', phoneNumber: { primary: '8325550105' }, address: { line1: '77 Bay Dr', city: 'Houston', county: 'Harris', zip: '77002' } },
  { _id: '6750000000000000000000c6', firstName: 'Michael', lastName: 'Brown', phoneNumber: { primary: '8325550106' }, address: { city: 'Sugar Land', county: 'Fort Bend', zip: '77478' } }
];

// attendees here are the event registrations (at least one is required)
const sampleEvents = [
  { _id: '6750000000000000000000e1', name: 'Community Health Fair', date: daysFromNow(-30), description: 'Screenings and health information', address: { line1: '500 Center St', city: 'Houston', county: 'Harris', zip: '77002' }, services: ['6750000000000000000000a1', '6750000000000000000000a3'], attendees: ['6750000000000000000000c1', '6750000000000000000000c2', '6750000000000000000000c3'] },
  { _id: '6750000000000000000000e2', name: 'Flu Shot Clinic', date: daysFromNow(-10), description: 'Walk-in flu shots', address: { line1: '12 Clinic Way', city: 'Houston', county: 'Harris', zip: '77004' }, services: ['6750000000000000000000a2'], attendees: ['6750000000000000000000c1', '6750000000000000000000c4'] },
  { _id: '6750000000000000000000e3', name: 'Healthy Cooking Workshop', date: daysFromNow(14), description: 'Cooking demo with a nutritionist', address: { line1: '88 Market St', city: 'Pasadena', county: 'Harris', zip: '77506' }, services: ['6750000000000000000000a3'], attendees: [] }
];

// One record of each kind in the OTHER organization. Logged in to ORG_ID, you should never see these.
const otherOrgService = { _id: '6750000000000000000000b2', name: 'Other Org Dental Checkups', description: 'Belongs to the test organization', status: 'Active' };
const otherOrgClient = { _id: '6750000000000000000000b3', firstName: 'Other', lastName: 'Orgclient', phoneNumber: { primary: '5125550100' }, address: { city: 'Austin', county: 'Travis', zip: '78701' } };
const otherOrgEvent = { _id: '6750000000000000000000b4', name: 'Other Org Dental Day', date: daysFromNow(-5), description: 'Belongs to the test organization', services: ['6750000000000000000000b2'], attendees: ['6750000000000000000000b3'] };

// ---------------------------------------------------------------------------
// 3. Helpers that only insert when the record doesn't exist yet
// ---------------------------------------------------------------------------
const summary = [];

// $setOnInsert only writes the fields when the record is NEW, so re-running
// never overwrites changes the team made in the app
async function insertIfMissing(model, label, doc) {
  const result = await model.updateOne(
    { _id: doc._id },
    { $setOnInsert: doc },
    { upsert: true }
  );
  summary.push(`${result.upsertedCount ? 'created ' : 'exists  '} ${label}`);
}

// Users are matched by username. The password is (re)hashed with bcrypt every run,
// so the demo accounts always work with the values in .env. No plaintext is ever stored.
async function upsertUser(username, password, role, orgId) {
  const hash = await bcrypt.hash(password, 10);
  const result = await users.updateOne(
    { username: username.toLowerCase() },
    {
      $set: { password: hash, role, org: new ObjectId(orgId) },
      $setOnInsert: { _id: new ObjectId() }
    },
    { upsert: true }
  );
  summary.push(`${result.upsertedCount ? 'created ' : 'updated '} user "${username}" (${role})`);
}

// ---------------------------------------------------------------------------
// 4. Run everything
// ---------------------------------------------------------------------------
async function main() {
  checkConfig();

  console.log('Connecting to MongoDB...');
  // fail after 10 seconds instead of hanging if the database can't be reached
  await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 10000 });
  console.log(`Connected to database "${mongoose.connection.name}"\n`);

  // Indexes the app depends on (unique usernames, faster org lookups)
  await users.createIndexes();
  await events.collection.createIndex({ org: 1, date: -1 });
  await clients.collection.createIndex({ orgs: 1 });
  await services.collection.createIndex({ org: 1 });
  summary.push('ensured   indexes (users.username unique, org lookups)');

  // Organizations
  await insertIfMissing(orgs, 'organization "Community Health Center"', { _id: new ObjectId(ORG_ID), name: 'Community Health Center' });
  await insertIfMissing(orgs, 'test organization "Other Test Org"', { _id: new ObjectId(OTHER_ORG_ID), name: 'Other Test Org' });

  // Demo accounts
  await upsertUser(process.env.SEED_VIEWER_USERNAME, process.env.SEED_VIEWER_PASSWORD, 'viewer', ORG_ID);
  await upsertUser(process.env.SEED_EDITOR_USERNAME, process.env.SEED_EDITOR_PASSWORD, 'editor', ORG_ID);

  // Sample data for the main organization
  for (const s of sampleServices) {
    await insertIfMissing(services, `service "${s.name}"`, { ...s, org: ORG_ID });
  }
  for (const c of sampleClients) {
    await insertIfMissing(clients, `client "${c.firstName} ${c.lastName}"`, { ...c, orgs: [ORG_ID] });
  }
  for (const e of sampleEvents) {
    await insertIfMissing(events, `event "${e.name}" (${e.attendees.length} registered)`, { ...e, org: ORG_ID });
  }

  // Sample data for the test organization
  await insertIfMissing(services, `service "${otherOrgService.name}" (test org)`, { ...otherOrgService, org: OTHER_ORG_ID });
  await insertIfMissing(clients, `client "${otherOrgClient.firstName} ${otherOrgClient.lastName}" (test org)`, { ...otherOrgClient, orgs: [OTHER_ORG_ID] });
  await insertIfMissing(events, `event "${otherOrgEvent.name}" (test org)`, { ...otherOrgEvent, org: OTHER_ORG_ID });

  console.log('Summary:');
  summary.forEach((line) => console.log(`  ${line}`));
  console.log('\nDone. Log in with:');
  console.log(`  editor: ${process.env.SEED_EDITOR_USERNAME} / ${process.env.SEED_EDITOR_PASSWORD}`);
  console.log(`  viewer: ${process.env.SEED_VIEWER_USERNAME} / ${process.env.SEED_VIEWER_PASSWORD}`);
  console.log(`\nIsolation check: logged in as ${process.env.SEED_EDITOR_USERNAME}, the test org's client`);
  console.log(`  ${otherOrgClient._id} must return 404 (GET /clients/id/${otherOrgClient._id}).`);
}

main()
  .then(() => mongoose.disconnect())
  .catch(async (err) => {
    // print only the message, so a connection string with a password is never shown
    console.error('\ndb:init failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });