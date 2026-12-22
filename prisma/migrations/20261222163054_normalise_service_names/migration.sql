UPDATE "topics"
    SET "service_name" = LOWER(BTRIM("service_name"))
    WHERE "service_name" <> LOWER(BTRIM("service_name"));