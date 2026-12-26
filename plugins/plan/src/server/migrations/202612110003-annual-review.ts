import { Migration } from '@nocobase/server';
import { hostDatabase } from '../database';
import { applyAnnualSchema } from './annual';

export default class AnnualReviewMigration extends Migration {
  on = 'beforeLoad' as const;

  async up() {
    await hostDatabase(this.app.db.sequelize).transaction(applyAnnualSchema);
  }
}
