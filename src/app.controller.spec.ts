import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { EnrollmentService } from './enrollment.service';

// AppController injects EnrollmentService (which depends on a
// CATALOG_SERVICE gRPC client + a PrismaClient). The default
// `useValue: {}` provider is enough to satisfy DI for the shape tests
// below — none of the gRPC methods are actually invoked, so we don't
// need a real catalog gRPC client or a Prisma connection in the unit
// suite.
describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        {
          provide: EnrollmentService,
          useValue: {},
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('gRPC controller shape', () => {
    it('should be defined', () => {
      expect(appController).toBeDefined();
    });
  });
});
