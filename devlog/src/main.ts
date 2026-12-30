import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: 'http://localhost:5173' });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('DevLog AI API')
    .setDescription('개발자의 활동을 자동 수집·연결하고 AI로 문서를 생성하는 API')
    .setVersion('0.1.0')
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api', app, swaggerDocument);

  // 로그인 확인이 없는 서버라 이 PC에서만 접속되게 한다.
  await app.listen(3000, '127.0.0.1');
}

bootstrap();
