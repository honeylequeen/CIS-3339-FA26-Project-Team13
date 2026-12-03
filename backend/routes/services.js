const express = require('express');
const { services, events } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const { HttpError, asyncRoute } = require('../middleware/errors');
const { withOrg, objectId, fields, escapeRegex } = require('../utils/organization');
const router = express.Router();
router.use(requireAuth);
const editor = requireRole('editor');
const serviceFields = ['name', 'description', 'status'];

router.get('/', asyncRoute(async (req, res) => {
  res.json(await services.find(withOrg({}, req)).sort({ updatedAt: -1 }));
}));

router.get('/search', asyncRoute(async (req, res) => {
  if (!['name', 'description'].includes(req.query.searchBy)) throw new HttpError(400, 'Invalid searchBy');
  const key = req.query.searchBy;
  res.json(await services.find(withOrg({
    [key]: { $regex: escapeRegex(req.query[key]), $options: 'i' }
  }, req)));
}));

router.get('/id/:id', asyncRoute(async (req, res) => {
  const service = await services.findOne(withOrg({ _id: objectId(req.params.id) }, req));
  if (!service) throw new HttpError(404, 'Service not found');
  res.json(service);
}));

router.post('/', editor, asyncRoute(async (req, res) => {
  const service = fields(req.body, serviceFields);
  service.org = req.user.orgId;
  await services.create(service);
  res.status(200).send('New service created successfully');
}));

router.put('/update/:id', editor, asyncRoute(async (req, res) => {
  const service = await services.findOneAndUpdate(
    withOrg({ _id: objectId(req.params.id) }, req),
    { $set: fields(req.body, serviceFields) },
    { new: true, runValidators: true }
  );
  if (!service) throw new HttpError(404, 'Service not found');
  res.send('Service updated successfully');
}));

router.delete('/:id', editor, asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  const filter = withOrg({ _id: id }, req);
  if (!(await services.findOne(filter))) throw new HttpError(404, 'Service not found');
  if (await events.exists(withOrg({ services: id }, req))) {
    throw new HttpError(400, 'Service is being used by events');
  }
  if (!(await services.findOneAndDelete(filter))) throw new HttpError(404, 'Service not found');
  res.send('Service deleted successfully');
}));

module.exports = router;

