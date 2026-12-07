#include <Adafruit_LSM6DSOX.h>

constexpr unsigned long kBaudRate = 115200;
constexpr unsigned long kSamplePeriodMs = 10;

Adafruit_LSM6DSOX imu;
unsigned long lastSampleMs;

void printField(float value) {
  Serial.print(',');
  Serial.print(value, 3);
}

void setup() {
  Serial.begin(kBaudRate);
  if (!imu.begin_I2C()) {
    Serial.println(F("# LSM6DSOX not found. Check power, SDA, and SCL."));
    while (true) {
      delay(1000);
    }
  }

  imu.setAccelRange(LSM6DS_ACCEL_RANGE_4_G);
  imu.setGyroRange(LSM6DS_GYRO_RANGE_500_DPS);
  imu.setAccelDataRate(LSM6DS_RATE_104_HZ);
  imu.setGyroDataRate(LSM6DS_RATE_104_HZ);

  Serial.println(F("time_ms,ax,ay,az,gx,gy,gz"));
  lastSampleMs = millis();
}

void loop() {
  const unsigned long now = millis();
  if (now - lastSampleMs < kSamplePeriodMs) {
    return;
  }
  // After a delay, take one fresh reading rather than emitting a burst.
  lastSampleMs = now;

  sensors_event_t accel, gyro, temperature;
  imu.getEvent(&accel, &gyro, &temperature);

  Serial.print(now);
  printField(accel.acceleration.x);
  printField(accel.acceleration.y);
  printField(accel.acceleration.z);
  printField(gyro.gyro.x);
  printField(gyro.gyro.y);
  printField(gyro.gyro.z);
  Serial.println();
}
