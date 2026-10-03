# Imagem base com JDK (compila o projeto dentro da própria build)
FROM eclipse-temurin:21-jdk

WORKDIR /app

# Código, biblioteca e páginas web
COPY src/ src/
COPY lib/ lib/
COPY web/ web/

# Compila (mesmos comandos do README, agora dentro da imagem)
RUN javac -encoding UTF-8 -cp lib/gson-2.10.1.jar -d bin $(find src -name "*.java")

EXPOSE 8080

CMD ["java", "-cp", "bin:lib/gson-2.10.1.jar", "com.camera.server.ServidorWeb"]
