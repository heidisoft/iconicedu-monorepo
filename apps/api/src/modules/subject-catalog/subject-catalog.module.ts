import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { SubjectCatalogController } from '@iconicedu/api/modules/subject-catalog/subject-catalog.controller';
import { SubjectCatalogService } from '@iconicedu/api/modules/subject-catalog/subject-catalog.service';

@Module({
  imports: [AuthModule],
  controllers: [SubjectCatalogController],
  providers: [SubjectCatalogService],
  exports: [SubjectCatalogService],
})
export class SubjectCatalogModule {}
