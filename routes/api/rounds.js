//= =======================================================================
//                          Libraries
//= =======================================================================

const express = require('express');

const publicRouter = express.Router();
const privateRouter = express.Router();
const adminRouter = express.Router();
const query = require('../../helper/query-helper');
const { ObjectId } = require('mongoose').Types;
const logger = require('../../config/logger').mainLogger;
const competitiondb = require('../../models/competition');
const auth = require('../../helper/authLevels');
const { ACCESSLEVELS } = require('../../models/user');
const access = require('../../helper/access');

publicRouter.get('/', access.superAdmin('the rounds of every competition'), function (req, res) {
  query.doFindResultSortQuery(req, res, null, null, competitiondb.round);
});

publicRouter.get('/:roundid', access.of(competitiondb.round, 'params.roundid', ACCESSLEVELS.VIEW), function (req, res, next) {
  const id = req.params.roundid;

  if (!ObjectId.isValid(id)) {
    return next();
  }

  query.doIdQuery(req, res, id, '', competitiondb.round);
});

adminRouter.put('/:roundid', access.of(competitiondb.round, 'params.roundid', ACCESSLEVELS.ADMIN), function (req, res, next) {
  const id = req.params.roundid;
  if (!ObjectId.isValid(id)) return next();

  const lineDirection = String(req.body.lineDirection || 'DEFAULT').toUpperCase();
  if (!['DEFAULT', 'LEFT', 'RIGHT'].includes(lineDirection)) {
    return res.status(400).send({ msg: 'Direction must be DEFAULT, LEFT or RIGHT' });
  }
  competitiondb.round.findByIdAndUpdate(
    id,
    { lineDirection },
    { new: true, runValidators: true }
  ).exec(function (err, round) {
    if (err) {
      logger.error(err);
      return res.status(400).send({ msg: 'Could not update round', err: err.message });
    }
    if (!round) return res.status(404).send({ msg: 'Round not found' });
    res.status(200).send(round);
  });
});

adminRouter.delete('/:roundid', access.of(competitiondb.round, 'params.roundid', ACCESSLEVELS.ADMIN), function (req, res, next) {
  const id = req.params.roundid;

  if (!ObjectId.isValid(id)) {
    return next();
  }

  competitiondb.round.deleteOne({ _id: id }, function (err) {
    if (err) {
      logger.error(err);
      res.status(400).send({ msg: 'Could not remove round', err: err.message });
    } else {
      res.status(200).send({ msg: 'Round has been removed!' });
    }
  });
});

adminRouter.post('/', access.competition(ACCESSLEVELS.ADMIN, 'body.competition'), function (req, res) {
  const round = req.body;
  if (!auth.authCompetition(req.user, round.competition, ACCESSLEVELS.ADMIN)) return res.status(401).send(auth.NO_AUTHORITY);

  const newRound = new competitiondb.round({
    name: round.name,
    competition: round.competition,
    lineDirection: round.lineDirection || 'DEFAULT'
  });

  newRound.save(function (err, data) {
    if (err) {
      logger.error(err);
      res.status(400).send({ msg: 'Error saving round', err: err.message });
    } else {
      res.location(`/api/rounds/${data._id}`);
      res.status(201).send({ msg: 'New round has been saved', id: data._id });
    }
  });
});

publicRouter.all('*', function (req, res, next) {
  next();
});
privateRouter.all('*', function (req, res, next) {
  next();
});

module.exports.public = publicRouter;
module.exports.private = privateRouter;
module.exports.admin = adminRouter;
