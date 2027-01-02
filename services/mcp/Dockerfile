FROM maven:3.9-eclipse-temurin-21 AS builder

WORKDIR /app

COPY services/mcp/pom.xml ./pom.xml
RUN mvn -B dependency:go-offline

COPY services/mcp/src ./src

RUN mvn -B clean package -DskipTests

FROM eclipse-temurin:21-jre

WORKDIR /app

RUN mkdir -p /app/data

COPY --from=builder /app/target/*.jar /app/app.jar

EXPOSE 8081

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
