import { Migration } from '@nocobase/server';
import { hostDatabase } from '../database';
import { applyPlanningSchema } from './schema';

export default class TrackImportedPlanningRows extends Migration {
  on = 'beforeLoad' as const;

  async up() {
    await applyPlanningSchema(hostDatabase(this.app.db.sequelize));
  }
}
