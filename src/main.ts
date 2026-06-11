import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';

// Proto files are committed in-repo at contracts/ (synced from
// maestria-grpc-contracts). PROTO_PATH can override at runtime.
//
// Resolution order for the proto path:
//   1. $PROTO_PATH (explicit override, used by docker-compose)
//   2. <cwd>/contracts (local dev: `npm run start:dev` from repo root)
//   3. /app/protos (Docker image, where the Dockerfile copies contracts/)
const PROTO_FILENAME = 'enrollment.proto';

function resolveProtoPath(): string {
  const env = process.env.PROTO_PATH;
  if (env) return env;
  const devPath = join(process.cwd(), 'contracts');
  if (existsSync(join(devPath, PROTO_FILENAME))) return devPath;
  return '/app/protos';
}

async function bootstrap() {
  const protoPath = resolveProtoPath();
  const app = await NestFactory.create(AppModule);

  // gRPC Microservice
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.GRPC,
    options: {
      package: 'enrollment',
      protoPath: join(protoPath, PROTO_FILENAME),
      url: '0.0.0.0:50054',
    },
  });

  // RabbitMQ Microservice (consumer side of the sales -> enrollment event flow).
  // This service LISTENS on the `sales_queue` queue, consuming `course.purchased`
  // events emitted by maestria-sales-service. The broker is the same RabbitMQ
  // host that lives in maestria-infra.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL || 'amqp://localhost:5672'],
      queue: 'sales_queue',
      queueOptions: {
        durable: true,
      },
    },
  });

  await app.startAllMicroservices();
  await app.listen(3004); // Or any unused port for the hybrid app
  console.log(`Enrollment Service listening (gRPC 50054 & RMQ sales_queue, protoPath=${protoPath})`);
}
bootstrap();
