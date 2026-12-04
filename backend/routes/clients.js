const express = require('express');
const { clients, events } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const { HttpError, asyncRoute } = require('../middleware/errors');
const { withOrg, objectId, fields, escapeRegex } = require('../utils/organization');
const router = express.Router();
router.use(requireAuth);
const editor = requireRole('editor');
const clientFields = ['firstName', 'middleName', 'lastName', 'email', 'phoneNumber', 'address'];

router.get('/', asyncRoute(async (req, res) => {
  res.json(await clients.find(withOrg({}, req, 'orgs')));
}));

router.get('/byzip', asyncRoute(async (req, res) => {
  res.json(await clients.aggregate([
    { $match: withOrg({ 'address.zip': { $exists: true, $ne: '' } }, req, 'orgs') },
    { $group: { _id: '$address.zip', count: { $sum: 1 } } }
  ]));
}));

router.get('/search', asyncRoute(async (req, res) => {
  let filter;
  if (req.query.searchBy === 'name') {
    filter = {};
    if (req.query.firstName) filter.firstName = { $regex: escapeRegex(req.query.firstName), $options: 'i' };
    if (req.query.lastName) filter.lastName = { $regex: escapeRegex(req.query.lastName), $options: 'i' };
  } else if (req.query.searchBy === 'number') {
    filter = { 'phoneNumber.primary': { $regex: escapeRegex(req.query.phoneNumber), $options: 'i' } };
  } else {
    throw new HttpError(400, 'Invalid searchBy');
  }
  res.json(await clients.find(withOrg(filter, req, 'orgs')));
}));

router.get('/id/:id', asyncRoute(async (req, res) => {
  const client = await clients.findOne(withOrg({ _id: objectId(req.params.id) }, req, 'orgs'));
  if (!client) throw new HttpError(404, 'Client not found');
  res.json(client);
}));

router.post('/', editor, asyncRoute(async (req, res) => {
  const client = fields(req.body, clientFields);
  client.orgs = [req.user.orgId];
  await clients.create(client);
  res.status(200).send('New client created successfully');
}));

router.put('/update/:id', editor, asyncRoute(async (req, res) => {
  const client = await clients.findOneAndUpdate(
    withOrg({ _id: objectId(req.params.id) }, req, 'orgs'),
    { $set: fields(req.body, clientFields) },
    { new: true, runValidators: true }
  );
  if (!client) throw new HttpError(404, 'Client not found');
  res.status(200).send('Client updated successfully');
}));

router.delete('/:id', editor, asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  const filter = withOrg({ _id: id }, req, 'orgs');
  if (!(await clients.findOne(filter))) throw new HttpError(404, 'Client not found');
  if (await events.exists(withOrg({ attendees: id }, req))) {
    throw new HttpError(400, "Client is signed up for events and can't be deleted");
  }
  if (!(await clients.findOneAndDelete(filter))) throw new HttpError(404, 'Client not found');
  res.send('Client deleted successfully');
}));

module.exports = router;

