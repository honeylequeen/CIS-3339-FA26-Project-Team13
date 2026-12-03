const express = require('express');
const { events, clients, services } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const { HttpError, asyncRoute } = require('../middleware/errors');
const { withOrg, objectId, fields, escapeRegex } = require('../utils/organization');
const router = express.Router();
router.use(requireAuth);
const editor = requireRole('editor');
const eventFields = ['name', 'services', 'date', 'address', 'description'];

async function eventById(id, req) {
  const event = await events.findOne(withOrg({ _id: objectId(id) }, req));
  if (!event) throw new HttpError(404, 'Event not found');
  return event;
}

async function clientById(id, req) {
  const client = await clients.findOne(withOrg({ _id: objectId(id) }, req, 'orgs'));
  if (!client) throw new HttpError(404, 'Client not found');
  return client;
}

// Event service references must belong to the same organization too.
async function validateServices(data, req) {
  if (data.services === undefined) return;
  if (!Array.isArray(data.services)) throw new HttpError(400, 'Services must be an array');
  const ids = [...new Set(data.services.map(objectId))];
  const count = await services.countDocuments(withOrg({ _id: { $in: ids } }, req));
  if (count !== ids.length) throw new HttpError(404, 'Service not found');
  data.services = ids;
}

router.get('/', asyncRoute(async (req, res) => {
  res.json(await events.find(withOrg({}, req)).sort({ date: -1 }));
}));

router.get('/attendance', asyncRoute(async (req, res) => {
  const start = new Date();
  start.setMonth(start.getMonth() - 2);
  res.json(await events.find(withOrg({ date: { $gte: start } }, req)).sort({ date: 1 }));
}));

router.get('/search', asyncRoute(async (req, res) => {
  let filter;
  if (req.query.searchBy === 'name') {
    filter = { name: { $regex: escapeRegex(req.query.name), $options: 'i' } };
  } else if (req.query.searchBy === 'date') {
    if (typeof req.query.eventDate !== 'string' || !req.query.eventDate ||
        !Number.isFinite(Date.parse(req.query.eventDate))) {
      throw new HttpError(400, 'Invalid event date');
    }
    filter = { date: new Date(req.query.eventDate) };
  } else {
    throw new HttpError(400, 'Invalid searchBy');
  }
  res.json(await events.find(withOrg(filter, req)));
}));

router.get('/id/:id', asyncRoute(async (req, res) => {
  res.json(await eventById(req.params.id, req));
}));

router.get('/client/:id', asyncRoute(async (req, res) => {
  await clientById(req.params.id, req);
  res.json(await events.find(withOrg({ attendees: req.params.id }, req)));
}));

router.get('/client/:id/not-registered', asyncRoute(async (req, res) => {
  await clientById(req.params.id, req);
  res.json(await events.find(withOrg({ attendees: { $nin: [req.params.id] } }, req)));
}));

router.get('/attendees/:id', asyncRoute(async (req, res) => {
  const event = await eventById(req.params.id, req);
  res.json(await clients.find(withOrg({ _id: { $in: event.attendees } }, req, 'orgs')));
}));

router.get('/service/:id', asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  if (!(await services.findOne(withOrg({ _id: id }, req)))) {
    throw new HttpError(404, 'Service not found');
  }
  res.json(await events.find(withOrg({ services: id }, req))
    .select({ _id: 1, name: 1, date: 1, address: { line1: 1 } }).lean());
}));

router.post('/', editor, asyncRoute(async (req, res) => {
  const data = fields(req.body, eventFields);
  await validateServices(data, req);
  data.org = req.user.orgId;
  data.attendees = [];
  await events.create(data);
  res.status(200).send('New event created successfully');
}));

router.put('/update/:id', editor, asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  await eventById(id, req);
  const data = fields(req.body, eventFields);
  await validateServices(data, req);
  const event = await events.findOneAndUpdate(
    withOrg({ _id: id }, req), { $set: data }, { new: true, runValidators: true }
  );
  if (!event) throw new HttpError(404, 'Event not found');
  res.send('Event updated successfully');
}));

// Keep the template's query parameters: ?event=<id>&client=<id>.
router.put('/register', editor, asyncRoute(async (req, res) => {
  const eventId = objectId(req.query.event);
  const clientId = objectId(req.query.client);
  const event = await eventById(eventId, req);
  await clientById(clientId, req);
  // Preserve the template's registration behavior here. Atomic/idempotent
  // registration and the required B1 response messages are the next task.
  if ((event.attendees || []).some((id) => String(id) === clientId)) {
    throw new HttpError(400, 'Client already added to event');
  }
  const result = await events.updateOne(
    withOrg({ _id: eventId }, req),
    { $push: { attendees: clientId } },
    { runValidators: true }
  );
  if (!result.matchedCount) throw new HttpError(404, 'Event not found');
  return res.status(200).send('Client added to event');
}));

router.put('/deregister', editor, asyncRoute(async (req, res) => {
  const eventId = objectId(req.query.event);
  const clientId = objectId(req.query.client);
  await eventById(eventId, req);
  await clientById(clientId, req);
  // Preserve the existing success response; B1 adds the explicit absent case.
  const result = await events.updateOne(
    withOrg({ _id: eventId }, req),
    { $pull: { attendees: clientId } },
    { runValidators: true }
  );
  if (!result.matchedCount) throw new HttpError(404, 'Event not found');
  return res.status(200).send('Client deregistered with event');
}));

router.delete('/:id', editor, asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  await eventById(id, req);
  // Check emptiness in the delete itself, rather than only in a previous read.
  const deleted = await events.findOneAndDelete(withOrg({
    _id: id, attendees: { $size: 0 }
  }, req));
  if (!deleted) throw new HttpError(400, "Event has attendees and can't be deleted");
  res.send('Event deleted successfully');
}));

module.exports = router;

